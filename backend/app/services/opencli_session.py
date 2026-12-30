"""v0.7.1 opencli session 子命令封装。

调用 `opencli session <show|launch|close> <session_name>` 子命令，
与 opencli_runner.py 互补：runner 用于执行养号 action，
本模块用于账号登录生命周期（探活/启 panel/关 session）。

**绝不启浏览器背景进程**：show 是纯 HTTP 探活；launch 启 headless panel；
close 只关 session + 删 storage_state。
"""
from __future__ import annotations

import json
import logging
import subprocess
from typing import Any

logger = logging.getLogger(__name__)

# 探活 / 启 panel 都是轻量动作，10s 足够
DEFAULT_TIMEOUT = 10  # 秒


class OpencliError(Exception):
    """opencli 命令执行失败（exit code != 0 / 超时 / JSON 解析失败）。"""

    def __init__(self, message: str, stderr: str = ""):
        super().__init__(message)
        self.stderr = stderr


def _run(args: list[str], timeout: int = DEFAULT_TIMEOUT) -> dict[str, Any]:
    """执行 opencli 子命令；返回解析后的 JSON dict。

    Raises:
        OpencliError: subprocess 非 0、超时、stdout 非 JSON
    """
    cmd = ["opencli", *args]
    logger.info("opencli_session call: %s", " ".join(cmd))
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired as e:
        raise OpencliError(f"opencli timeout ({timeout}s): {' '.join(cmd)}") from e
    except FileNotFoundError as e:
        raise OpencliError("opencli binary not found in PATH") from e

    if proc.returncode != 0:
        raise OpencliError(
            f"opencli exit={proc.returncode}: {' '.join(cmd)}",
            stderr=proc.stderr,
        )
    if not proc.stdout.strip():
        # opencli 部分子命令可能无 stdout；返回空 dict
        return {}
    try:
        return json.loads(proc.stdout)
    except json.JSONDecodeError as e:
        raise OpencliError(f"opencli stdout not JSON: {proc.stdout[:200]}") from e


def show_status(session_name: str, timeout: int = DEFAULT_TIMEOUT) -> dict[str, Any]:
    """轻量探活：调 `opencli session show <name> --json`。

    返回 dict，至少含 logged_in bool。
    不启浏览器、不发起网络请求。
    """
    return _run(["session", "show", session_name, "--json"], timeout=timeout)


def launch_panel(
    session_name: str,
    port: int = 9223,
    timeout: int = DEFAULT_TIMEOUT,
) -> dict[str, Any]:
    """启动扫码 panel：调 `opencli session launch <name> --port <port> --headless`。

    返回 dict，至少含 panel_url（前端在新 tab 打开扫码）。
    真实启浏览器（headless），由 opencli 自己管理生命周期。
    """
    return _run(
        ["session", "launch", session_name, "--port", str(port), "--headless"],
        timeout=timeout,
    )


def close_session(session_name: str, timeout: int = DEFAULT_TIMEOUT) -> dict[str, Any]:
    """关闭 session：调 `opencli session close <name>`。

    返回 dict，至少含 closed bool。
    opencli 内部会删 storage_state。
    """
    return _run(["session", "close", session_name], timeout=timeout)