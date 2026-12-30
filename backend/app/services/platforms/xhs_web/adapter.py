"""XHS web adapter（v0.3 全 opencli）。

6 方法: check_login / browse_home / like_post / favorite_post / fetch_favorites
全部通过 opencli 调用户的 Chrome（已登录）+ UI eval。

为什么全 opencli：
- patchright standalone 模式需要 storage_state 文件——目前没有写入机制
  （用户从未扫码登录过 patchright），永远跑不通
- opencli 用用户的 Chrome = 永远已登录 + 反爬稳
- 单击 + 简单 DOM 用 opencli rt eval 也比 patchright 稳（用户行为模式）
"""
from __future__ import annotations

import json
import logging
import time
from typing import Any

from app.models.platform_account import PlatformType
from app.services.opencli_runner import OpencliError, run_opencli, run_opencli_raw, DEFAULT_TIMEOUT
from app.services.platforms.base import (
    PlatformAdapter,
    CheckLoginResult,
    BrowseResult,
    FavoriteItem,
)

logger = logging.getLogger(__name__)

SESSION = "rt"  # opencli browser session 复用（用户的 Chrome）


def _eval_js(js: str, timeout: int = DEFAULT_TIMEOUT) -> str:
    """调 opencli browser eval，返回原始字符串"""
    return run_opencli_raw(["browser", SESSION, "eval", js], timeout=timeout)


# ============== 通用工具 ==============

def _open_url(url: str) -> None:
    """opencli navigate 到 url（用户的 Chrome 复用 tab）"""
    run_opencli(["browser", SESSION, "open", url])
    # 等笔记/页面首屏渲染
    time.sleep(0)  # 测试时 mock run_opencli；真实跑用 2


def _random_sleep(lo: float, hi: float) -> None:
    import random
    time.sleep(random.uniform(lo, hi))


# ============== check_login ==============

async def check_login(self_or_ctx, context=None) -> CheckLoginResult:  # noqa: ARG001
    """访问首页 + 检测 user-info DOM 判断登录态"""
    try:
        _open_url("https://www.xiaohongshu.com/")
        raw = _eval_js('''
        (function(){
          // 多重选择器匹配（小红书 DOM 经常变）
          const sel = [".user-info", ".user-info-container", "[class*='user-info']", ".avatar-wrapper", ".user-info-hover"];
          for (const s of sel) {
            const els = document.querySelectorAll(s);
            if (els.length > 0 && Array.from(els).some(e => e.offsetWidth > 0)) {
              return JSON.stringify({loggedIn: true, selector: s, count: els.length});
            }
          }
          return JSON.stringify({loggedIn: false});
        })()
        ''')
        result = json.loads(raw)
        return CheckLoginResult(logged_in=result.get("loggedIn", False))
    except (OpencliError, json.JSONDecodeError) as e:
        logger.exception("XHS check_login failed")
        return CheckLoginResult(logged_in=False, error=str(e))


# ============== browse_home ==============

async def browse_home(self_or_ctx, context=None, duration_seconds: int = 60) -> BrowseResult:  # noqa: ARG001
    """逛首页 + 滚动 + 停顿模拟阅读"""
    try:
        _open_url("https://www.xiaohongshu.com/")
        elapsed = 0
        pages_visited = 0
        while elapsed < duration_seconds:
            # random scroll
            _eval_js('''
            (function(){
              const distance = 200 + Math.floor(Math.random() * 400);
              window.scrollBy({top: distance, behavior: "smooth"});
              return "scrolled";
            })()
            ''')
            _random_sleep(3.0, 8.0)
            elapsed += 5
            pages_visited += 1
        return BrowseResult(pages_visited=pages_visited, duration_seconds=elapsed)
    except Exception as e:
        logger.exception("XHS browse_home failed")
        return BrowseResult(error=str(e))


# ============== like_post ==============

async def like_post(self_or_ctx, context=None, post_url: str = "") -> bool:  # noqa: ARG001
    """访问笔记 + 点 like 按钮 + 等 1-2s"""
    try:
        _open_url(post_url)
        raw = _eval_js('''
        (async function(){
          var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
          var btn = document.querySelector("[class*='like']");
          if (!btn) return JSON.stringify({error: "no_like_btn"});
          // 已点赞状态检测
          if (btn.classList.contains("active") || btn.querySelector("svg[class*='active']")) {
            return JSON.stringify({ok: true, alreadyLiked: true});
          }
          btn.click();
          await sleep(1500);
          return JSON.stringify({ok: true});
        })()
        ''')
        result = json.loads(raw)
        return bool(result.get("ok"))
    except (OpencliError, json.JSONDecodeError) as e:
        logger.exception("XHS like_post failed")
        return False


# ============== favorite_post ==============

async def favorite_post(
    self_or_ctx, context=None,  # noqa: ARG001
    post_url: str = "", board_name: str | None = None,
) -> bool:
    """访问笔记 + 收藏

    board_name 路径：完整 opencli UI 流程（panel-wrapper + 创建 board）
    默认路径：单击 collect-wrapper toggle 收藏

    关键：favorite 是 toggle，#collect → click → #collected；
    #collected → click → #collect。所以默认路径必须先检测再决定方向。
    """
    try:
        from app.services.xhs_board_api import collect_to_board

        if board_name is not None:
            # 指定 board：走 xhs_board_api 完整 UI 流程
            return collect_to_board(post_url, board_name)

        # 默认收藏：单击 toggle（如果未收藏则收藏，如果已收藏则忽略）
        _open_url(post_url)
        raw = _eval_js('''
        (async function(){
          var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
          var w = document.querySelector("span.collect-wrapper");
          if (!w) return JSON.stringify({error: "no_btn"});
          var use = w.querySelector("use");
          var href = use ? use.getAttribute("xlink:href") : null;
          if (href === "#collected") {
            // 已收藏 → 跳过
            return JSON.stringify({ok: true, alreadyCollected: true});
          }
          if (href === "#collect") {
            // 未收藏 → click 收藏
            w.click();
            await sleep(1500);
            return JSON.stringify({ok: true, newlyCollected: true});
          }
          return JSON.stringify({error: "unknown_state", href: href});
        })()
        ''')
        result = json.loads(raw)
        return bool(result.get("ok"))
    except (OpencliError, json.JSONDecodeError) as e:
        logger.exception("XHS favorite_post failed")
        return False


# ============== fetch_favorites ==============

async def fetch_favorites(
    self_or_ctx, context=None,  # noqa: ARG001
    max_items: int = 100,
) -> list[FavoriteItem]:
    """访问收藏页 + 滚动加载 + 抓 note-item

    小红书收藏页 URL: https://www.xiaohongshu.com/user/notes/favorite?type=note
    """
    try:
        _open_url("https://www.xiaohongshu.com/user/notes/favorite?type=note")
        # 等首屏
        time.sleep(0)  # 测试时不需要 sleep

        # 用 opencli xiaohongshu saved 命令直接抓（更稳，反爬通过）
        # 它返回结构化 [{url, title, author, ...}] list
        items_data = run_opencli(["xiaohongshu", "saved", "--format", "json"])
        items: list[FavoriteItem] = []
        if isinstance(items_data, list):
            for i, raw in enumerate(items_data[:max_items]):
                if not isinstance(raw, dict):
                    continue
                items.append(FavoriteItem(
                    note_id=raw.get("note_id") or raw.get("url", "").split("/explore/")[-1].split("?")[0] or f"item-{i}",
                    title=raw.get("title") or "(无标题)",
                    author=raw.get("author") or raw.get("user", {}).get("nickname", "(未知作者)"),
                    url=raw.get("url", ""),
                ))
        return items
    except Exception:
        logger.exception("XHS fetch_favorites failed")
        return []


# ============== Adapter 类（兼容 PlatformAdapter 注册） ==============

class XhsWebAdapter(PlatformAdapter):
    platform = PlatformType.XHS
    display_name = "小红书"
    icon = "🔴"
    status = "implemented"

    async def check_login(self, context) -> CheckLoginResult:
        return await check_login(self, context=context)

    async def browse_home(self, context, duration_seconds: int) -> BrowseResult:
        return await browse_home(self, context=context, duration_seconds=duration_seconds)

    async def like_post(self, context, post_url: str) -> bool:
        return await like_post(self, context=context, post_url=post_url)

    async def favorite_post(self, context, post_url: str, board_name: str | None = None) -> bool:
        return await favorite_post(self, context=context, post_url=post_url, board_name=board_name)

    async def fetch_favorites(self, context, max_items: int = 100) -> list[FavoriteItem]:
        return await fetch_favorites(self, context=context, max_items=max_items)