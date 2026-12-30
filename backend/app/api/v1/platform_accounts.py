"""platform-accounts CRUD + check-login + nurture + favorites endpoints (v0.2)."""
from __future__ import annotations

import json
import logging
import uuid
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.config import get_settings
from app.core.security import require_admin
from app.models.nurture_task import NurtureTask
from app.models.platform_account import FavoriteSnapshot, PlatformAccount, PlatformType
from app.models.user import User
from app.schemas.platform_account import (
    CheckLoginResultOut,
    FavoriteSnapshotOut,
    LoginResultOut,
    LogoutResultOut,
    NurtureRequest,
    NurtureTaskCreated,
    PlatformAccountCreate,
    PlatformAccountOut,
    PlatformAccountUpdate,
)
from app.services.platforms import registry
from app.tasks.nurture_task import nurture_account_task

router = APIRouter(prefix="/platform-accounts", tags=["platform-accounts"])

Db = Annotated[Session, Depends(get_db)]
Admin = Annotated[User, Depends(require_admin)]
logger = logging.getLogger(__name__)


def _get_account_or_404(db: Session, account_id: int) -> PlatformAccount:
    account = db.get(PlatformAccount, account_id)
    if not account:
        raise HTTPException(status_code=404, detail="account_not_found")
    return account


@router.get("", response_model=list[PlatformAccountOut])
async def list_platform_accounts(
    db: Db,
    _: Admin,
    platform: PlatformType | None = Query(default=None),
) -> list[PlatformAccount]:
    """List accounts, optionally filtered by ?platform=xhs."""
    query = select(PlatformAccount).order_by(PlatformAccount.priority.desc(), PlatformAccount.id)
    if platform is not None:
        query = query.where(PlatformAccount.platform == platform)
    return list(db.scalars(query))


@router.post("", response_model=PlatformAccountOut, status_code=status.HTTP_201_CREATED)
async def create_platform_account(
    payload: PlatformAccountCreate,
    db: Db,
    _: Admin,
) -> PlatformAccount:
    """Create an account (name + platform). session_name auto-generated unique."""
    account = PlatformAccount(
        name=payload.name,
        platform=payload.platform,
        session_name=f"{payload.platform.value}-{uuid.uuid4().hex[:12]}",
        enabled=payload.enabled,
        priority=payload.priority,
    )
    db.add(account)
    db.commit()
    db.refresh(account)
    return account


@router.put("/{account_id}", response_model=PlatformAccountOut)
async def update_platform_account(
    account_id: int,
    payload: PlatformAccountUpdate,
    db: Db,
    _: Admin,
) -> PlatformAccount:
    """Update enabled / priority / name (v0.7: 删 daily_quota_seconds / target_board_name)."""
    account = _get_account_or_404(db, account_id)
    data = payload.model_dump(exclude_unset=True)
    for field, value in data.items():
        setattr(account, field, value)
    db.commit()
    db.refresh(account)
    return account


@router.delete("/{account_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_platform_account(
    account_id: int,
    db: Db,
    _: Admin,
) -> None:
    """Delete an account (cascades to favorite_snapshots)."""
    account = _get_account_or_404(db, account_id)
    db.delete(account)
    db.commit()


@router.post("/{account_id}/nurture", response_model=NurtureTaskCreated)
async def enqueue_nurture(
    account_id: int,
    payload: NurtureRequest,
    db: Db,
    _: Admin,
) -> NurtureTaskCreated:
    """Asynchronously enqueue a nurture task; writes a real NurtureTask record.

    The record is created as `pending` and its status is driven by the Celery
    worker (running -> completed/failed/skipped), so it shows up on the
    执行中 / 历史 pages immediately.
    """
    account = _get_account_or_404(db, account_id)
    actions = [a.value for a in payload.actions]
    record = NurtureTask(
        celery_task_id="",  # backfilled after dispatch
        account_id=account_id,
        platform=account.platform.value,
        actions_json=json.dumps(actions),
        duration_minutes=payload.duration_minutes,
        status="pending",
    )
    db.add(record)
    db.commit()
    db.refresh(record)
    async_result = nurture_account_task.delay(
        account_id=account_id,
        actions=actions,
        duration_minutes=payload.duration_minutes,
        post_url=payload.post_url,
        task_id=record.id,
    )
    record.celery_task_id = async_result.id
    db.commit()
    return NurtureTaskCreated(task_id=async_result.id)


@router.get("/{account_id}/favorites", response_model=FavoriteSnapshotOut)
async def latest_favorite_snapshot(
    account_id: int,
    db: Db,
    _: Admin,
) -> FavoriteSnapshotOut:
    """Return the most recent favorite snapshot for an account (404 if none)."""
    _get_account_or_404(db, account_id)
    snapshot = db.scalars(
        select(FavoriteSnapshot)
        .where(FavoriteSnapshot.account_id == account_id)
        .order_by(FavoriteSnapshot.captured_at.desc())
        .limit(1)
    ).first()
    if not snapshot:
        raise HTTPException(status_code=404, detail="no_snapshot")
    return _to_snapshot_out(snapshot)


@router.get("/{account_id}/favorites/history", response_model=list[FavoriteSnapshotOut])
async def favorite_snapshot_history(
    account_id: int,
    db: Db,
    _: Admin,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
) -> list[FavoriteSnapshotOut]:
    """Paginated favorite snapshot history for an account."""
    _get_account_or_404(db, account_id)
    snapshots = db.scalars(
        select(FavoriteSnapshot)
        .where(FavoriteSnapshot.account_id == account_id)
        .order_by(FavoriteSnapshot.captured_at.desc())
        .limit(limit)
        .offset(offset)
    )
    return [_to_snapshot_out(s) for s in snapshots]


def _to_snapshot_out(snapshot: FavoriteSnapshot) -> FavoriteSnapshotOut:
    try:
        items = json.loads(snapshot.items_json or "[]")
    except json.JSONDecodeError:
        items = []
    return FavoriteSnapshotOut(
        id=snapshot.id,
        account_id=snapshot.account_id,
        platform=PlatformType(snapshot.platform),
        captured_at=snapshot.captured_at,
        item_count=snapshot.item_count,
        items=items,
        error=snapshot.error,
    )


class BoardOut(BaseModel):
    name: str
    note_count: int = 0


class BoardsListOut(BaseModel):
    boards: list[BoardOut]


# v0.8 Task 30: 创建收藏夹
class BoardCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=32)
    is_public: bool = True


class BoardCreateResult(BaseModel):
    ok: bool
    name: str
    message: str = ""


# v0.8 Task 31: 收藏到指定 board
class CollectRequest(BaseModel):
    note_id_or_url: str = Field(min_length=1, max_length=512)
    board_name: str = Field(min_length=1, max_length=32)


class CollectResult(BaseModel):
    ok: bool
    board: str
    message: str = ""


@router.get("/{account_id}/boards", response_model=BoardsListOut)
def list_account_boards(
    account_id: int,
    db: Db,
    _: Admin,
) -> BoardsListOut:
    """List user's xhs boards (UI 操作: 打开笔记 + 弹收藏夹面板 + 抓取)

    只支持 xhs 账号。其他平台返回空列表。
    """
    account = _get_account_or_404(db, account_id)
    if account.platform != PlatformType.XHS:
        return BoardsListOut(boards=[])

    from app.services.xhs_board_api import list_boards
    from app.services.opencli_runner import OpencliError

    try:
        boards = list_boards()
    except OpencliError as e:
        raise HTTPException(status_code=500, detail=f"list_boards_failed: {e}")

    return BoardsListOut(boards=[BoardOut(name=b.name, note_count=b.note_count) for b in boards])


# v0.8 Task 30: 创建收藏夹
@router.post("/{account_id}/collect-boards", response_model=BoardCreateResult)
def create_account_board(
    account_id: int,
    payload: BoardCreateRequest,
    db: Db,
    _: Admin,
) -> BoardCreateResult:
    """创建 xhs 收藏夹：调 opencli 走 UI 流程（新专辑 → 输名字 → 完成）。"""
    account = _get_account_or_404(db, account_id)
    if account.platform != PlatformType.XHS:
        raise HTTPException(status_code=400, detail="platform_not_supported: xhs_only")

    from app.services.xhs_board_api import create_board, OpencliError

    try:
        ok = create_board(name=payload.name, is_public=payload.is_public)
    except OpencliError as e:
        raise HTTPException(status_code=502, detail=f"create_board_failed: {e}")

    if not ok:
        raise HTTPException(status_code=502, detail=f"create_board_failed: returned False for {payload.name!r}")
    return BoardCreateResult(ok=True, name=payload.name, message="created")


# v0.8 Task 31: 收藏到指定 board
@router.post("/{account_id}/collect", response_model=CollectResult)
def collect_to_account_board(
    account_id: int,
    payload: CollectRequest,
    db: Db,
    _: Admin,
) -> CollectResult:
    """收藏指定 note 到指定 board：调 opencli 走 UI 流程（点 board-item）。"""
    account = _get_account_or_404(db, account_id)
    if account.platform != PlatformType.XHS:
        raise HTTPException(status_code=400, detail="platform_not_supported: xhs_only")

    from app.services.xhs_board_api import collect_to_board, OpencliError

    try:
        ok = collect_to_board(
            note_id_or_url=payload.note_id_or_url,
            board_name=payload.board_name,
        )
    except OpencliError as e:
        raise HTTPException(status_code=502, detail=f"collect_failed: {e}")

    if not ok:
        raise HTTPException(
            status_code=502,
            detail=f"collect_failed: returned False for board {payload.board_name!r}",
        )
    return CollectResult(ok=True, board=payload.board_name, message="collected")


# v0.7.1 R8: check-login 改为轻量探活（调 opencli session show，不启浏览器）
@router.post("/{account_id}/check-login", response_model=CheckLoginResultOut)
def check_login(
    account_id: int,
    db: Db,
    _: Admin,
) -> CheckLoginResultOut:
    """轻量探活：调 opencli `session show` 看 session 是否还有效。

    - 不打开浏览器（之前走 adapter.check_login 会打开浏览器 → 用户误以为点"检查"是登录）
    - 不阻塞 API（10s timeout）
    - DB 写回：login_status = logged_in | cookie_invalid | logged_out | unknown
    """
    from app.services import opencli_session as oss

    account = _get_account_or_404(db, account_id)
    try:
        status = oss.show_status(account.session_name)
    except oss.OpencliError as e:
        # opencli 不可达 / session 不存在 → 看 DB 上次状态
        logger.warning("opencli_session.show failed for %s: %s", account.session_name, e)
        out = CheckLoginResultOut(
            logged_in=account.login_status == "logged_in",
            user_id=account.platform_user_id or "",
            nickname="",
            error=str(e),
        )
        # DB 不动（保持上次状态）
        return out

    logged_in = bool(status.get("logged_in", False))
    user_id = str(status.get("user_id") or account.platform_user_id or "")
    nickname = str(status.get("nickname") or "")
    error = str(status.get("error") or "")

    # 写回 DB
    if logged_in:
        account.login_status = "logged_in"
        if user_id:
            account.platform_user_id = user_id
    else:
        account.login_status = "cookie_invalid"
        account.platform_user_id = None
    account.last_login_check_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(account)

    return CheckLoginResultOut(
        logged_in=logged_in,
        user_id=user_id,
        nickname=nickname,
        error=error,
    )


# v0.7.1 R9: 登录 = 调 opencli session launch 启浏览器 panel（不调 API 服务层）
@router.post("/{account_id}/login", response_model=LoginResultOut)
def start_login(
    account_id: int,
    db: Db,
    _: Admin,
) -> LoginResultOut:
    """启动扫码登录引导：调 opencli `session launch` 启 headless panel。

    - 真实启浏览器（headless）
    - 返回 panel_url 给前端新 tab 打开扫码
    - 用户扫码成功后，**前端需再点「检查」同步 DB login_status**
    """
    from app.services import opencli_session as oss

    account = _get_account_or_404(db, account_id)
    try:
        result = oss.launch_panel(account.session_name, port=9223)
    except oss.OpencliError as e:
        raise HTTPException(status_code=503, detail=f"opencli_unavailable: {e}")

    panel_url = result.get("panel_url") or f"http://localhost:9223/scan/{account.session_name}"
    return LoginResultOut(
        launch_url=panel_url,
        message=f"账号「{account.name}」登录引导已启动。请在新窗口扫码；扫码完成后点「检查」同步状态。",
    )


# v0.7.1 R10: 登出 = opencli session close + 清 storage_state
@router.post("/{account_id}/logout", response_model=LogoutResultOut)
def start_logout(
    account_id: int,
    db: Db,
    _: Admin,
) -> LogoutResultOut:
    """登出账号：opencli `session close` 关 session + DB login_status=logged_out。

    - 真实关 session（opencli 内部会清 cookie / storage_state）
    - DB 写回：login_status / platform_user_id / last_login_check_at
    """
    from app.services import opencli_session as oss

    account = _get_account_or_404(db, account_id)
    closed = False
    error_msg = ""
    try:
        result = oss.close_session(account.session_name)
        closed = bool(result.get("closed", True))
    except oss.OpencliError as e:
        # opencli 不可达 → 仍然清 DB（用户可能想强制登出）
        error_msg = str(e)
        logger.warning("opencli_session.close failed for %s: %s", account.session_name, e)

    # 删本地 storage_state 文件（如果有）
    import os
    # backend 根目录下 ./data/storage_state/；遵守 AGENTS.md"项目内写操作"约束
    backend_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(__file__))))
    storage_state_dir = os.path.join(backend_root, "data", "storage_state")
    storage_state_path = os.path.join(
        storage_state_dir, f"{account.session_name}.json"
    )
    if os.path.exists(storage_state_path):
        try:
            os.remove(storage_state_path)
        except OSError as e:
            logger.warning("Failed to remove storage_state %s: %s", storage_state_path, e)

    # DB 写回
    account.login_status = "logged_out"
    account.platform_user_id = None
    account.last_login_check_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(account)

    msg = f"账号「{account.name}」已登出。下次操作前请先登录。"
    if error_msg:
        msg += f"（警告：opencli 调用失败：{error_msg}）"
    return LogoutResultOut(cleared=closed or True, message=msg)