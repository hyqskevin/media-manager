"""opencli subprocess 封装。

worker / API 层通过 `run_opencli(args)` 调全局 opencli 命令，解析 JSON 输出。
统一处理：subprocess 调用、超时、错误、JSON 解析。

为什么 subprocess + 全局 opencli：
- 不污染工程 package.json
- 复用 OpenCLIApp 提供的 1.8.5 binary
- 用户已经在 PATH 里装了 ~/.local/bin/opencli
"""
from __future__ import annotations

import json
import logging
import subprocess
from typing import Any

logger = logging.getLogger(__name__)

DEFAULT_TIMEOUT = 120  # 秒；养号 action 平均 30-60s，留 2 倍余量


class OpencliError(Exception):
    """opencli 命令执行失败（exit code != 0 或 JSON 解析失败）"""
    def __init__(self, message: str, stderr: str = ""):
        super().__init__(message)
        self.stderr = stderr


class OpencliTimeout(OpencliError):
    """opencli 命令超时"""
    def __init__(self, message: str, stderr: str = ""):
        super().__init__(message, stderr)
        self.message = message


def run_opencli(args: list[str], timeout: int = DEFAULT_TIMEOUT) -> Any:
    """调全局 opencli 命令，解析 JSON 输出。

    - args: 命令参数，例如 ["xiaohongshu", "feed"] 或 ["xiaohongshu", "whoami", "--format", "json"]
    - timeout: 超时秒数（默认120）
    - 返回 dict / list（JSON 解析后的结果）
    - 失败抛 OpencliError；超时抛 OpencliTimeout
    """
    cmd = ["opencli", *args]
    logger.debug("run_opencli: %s", " ".join(cmd))

    try:
        proc = subprocess.run(cmd, capture_output=True, timeout=timeout)
    except subprocess.TimeoutExpired as e:
        raise OpencliTimeout(
            f"opencli {args} timeout after {timeout}s",
            stderr=str(e),
        ) from e
    except FileNotFoundError as e:
        raise OpencliError(
            f"opencli binary not found in PATH (install OpenCLIApp or @jackwener/opencli): {e}",
            stderr="",
        ) from e

    if proc.returncode != 0:
        stderr_text = proc.stderr.decode(errors="replace")
        raise OpencliError(
            f"opencli {args} failed (exit={proc.returncode}): {stderr_text[:500]}",
            stderr=stderr_text,
        )

    try:
        return json.loads(proc.stdout.decode(errors="replace"))
    except json.JSONDecodeError as e:
        raise OpencliError(
            f"opencli {args} returned invalid JSON: {e}",
            stderr=proc.stdout.decode(errors="replace")[:500],
        ) from e


def run_opencli_raw(args: list[str], timeout: int = DEFAULT_TIMEOUT) -> str:
    """调全局 opencli 命令，返回 stdout 原始字符串（不解析 JSON）。

    用于 `browser eval` 这类返回字符串而非 JSON 的命令。
    """
    cmd = ["opencli", *args]
    logger.debug("run_opencli_raw: %s", " ".join(cmd))
    try:
        proc = subprocess.run(cmd, capture_output=True, timeout=timeout)
    except subprocess.TimeoutExpired as e:
        raise OpencliTimeout(
            f"opencli {args} timeout after {timeout}s",
            stderr=str(e),
        ) from e
    except FileNotFoundError as e:
        raise OpencliError(
            f"opencli binary not found in PATH: {e}",
            stderr="",
        ) from e

    if proc.returncode != 0:
        stderr_text = proc.stderr.decode(errors="replace")
        raise OpencliError(
            f"opencli {args} failed (exit={proc.returncode}): {stderr_text[:500]}",
            stderr=stderr_text,
        )

    return proc.stdout.decode(errors="replace").strip()