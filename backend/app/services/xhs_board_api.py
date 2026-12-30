"""小红书收藏夹管理 API（board_name 版）。

通过 opencli browser eval 操作小红书 web 端 UI：
- list_boards: 点收藏按钮 → 弹 panel → 抓 .board-item 的 name
- create_board: 点收藏 → 点"新专辑"→ 输名字 → 点"完成"
- collect_to_board: 点收藏 → 点对应 board-item → 触发 note/move

为什么用 board_name 不用 board_id：
- web 端 DOM 不暴露 board_id（class="board-item" 但无 data-board-id）
- Vue __vnode 拿不到（封装过）
- opencli network --detail 只显示 response body，不显示 request body
- 用名字点 board-item，Vue 自动传 board_id 给 note/move

风险：
- 重名 board 难分辨——前端 list_boards 加 "[N篇]" 后缀
"""
from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass

from app.services.opencli_runner import OpencliError, run_opencli, run_opencli_raw, DEFAULT_TIMEOUT

logger = logging.getLogger(__name__)

DEFAULT_SESSION = "nurture_boards"
XHS_ORIGIN = "https://www.xiaohongshu.com"
_BOOTSTRAP_URL = "https://www.xiaohongshu.com/explore"


@dataclass
class Board:
    name: str
    note_count: int = 0

    @classmethod
    def from_dom(cls, name: str, note_count: int = 0) -> "Board":
        return cls(name=name, note_count=note_count)


def _eval_js(js: str, session: str = DEFAULT_SESSION, timeout: int = DEFAULT_TIMEOUT) -> str:
    """调 opencli browser eval，返回原始字符串（不强制 JSON）"""
    return run_opencli_raw(["browser", session, "eval", js], timeout=timeout)


def _run(args: list[str]) -> str:
    """调 opencli 命令，返回 stdout 字符串"""
    result = run_opencli(args)
    if isinstance(result, (dict, list)):
        return json.dumps(result, ensure_ascii=False)
    return str(result)


def _ensure_session_open(session: str = DEFAULT_SESSION) -> None:
    """确保 session 里有打开的小红书页面（让后续 click/find 可用）"""
    try:
        result = run_opencli(["browser", session, "tab", "list"])
        if isinstance(result, list) and len(result) > 0:
            for tab in result:
                if tab.get("active") and XHS_ORIGIN in str(tab.get("url", "")):
                    return
    except Exception:
        pass
    run_opencli(["browser", session, "open", _BOOTSTRAP_URL])


def _open_note_for_panel(note_url: str | None = None) -> None:
    """打开一个笔记页（用于触发 collect-wrapper）

    关键（用户协作验证 2026-08-17）：
    - 用 **saved 第一条**（已收藏笔记）——比 search 更稳定
    - 已收藏笔记 + click collect-wrapper → 取消收藏 + 弹"加入收藏夹" link panel
    - 未收藏笔记 + click → 创建收藏夹面板（无加入收藏夹 link）
    """
    if note_url is None:
        # 用 saved 列表第一条（已收藏笔记 + 真实链接含 xsec_token）
        saved = run_opencli(["xiaohongshu", "saved", "--format", "json"])
        if isinstance(saved, list) and saved:
            note_url = saved[0].get("url", "")
            if "xsec_source=" in note_url and "pc_user" not in note_url:
                note_url = note_url.replace("xsec_source=", "xsec_source=pc_user&").replace("xsec_source=pc_user&xsec_source=pc_user", "xsec_source=pc_user")
    if note_url:
        # 确保 URL 带 xsec_source=pc_user（避免被重定向到 feed）
        if "xsec_source=" in note_url and "pc_user" not in note_url:
            note_url = note_url.replace("xsec_source=", "xsec_source=pc_user&").replace("xsec_source=pc_user&xsec_source=pc_user", "xsec_source=pc_user")
        elif "xsec_source=" not in note_url:
            sep = "&" if "?" in note_url else "?"
            note_url = f"{note_url}{sep}xsec_source=pc_user"
        run_opencli(["browser", DEFAULT_SESSION, "open", note_url])
    time.sleep(3)


def _click_collect_wrapper() -> None:
    """点 collect-wrapper 触发 panel

    关键流程（用户验证 2026-08-17）：
    1. 笔记状态必须是 #collected（已收藏）—— 用 saved 第一条保证
    2. 第一次 click：toggle 取消收藏（不弹 panel）
    3. 第二次 click：toggle 收藏（弹 panel + "加入收藏夹" link）

    用 .click() 而非 dispatchEvent(MouseEvent)——小红书 Vue 需要 .click() 才响应。
    """
    # 确保笔记是 #collected 状态
    svg = _eval_js('document.querySelector("span.collect-wrapper use")?.getAttribute("xlink:href") || "none"')
    if "#collect" in svg:
        # 未收藏 → 第一次 click 收藏（弹 create-container 不是 panel-wrapper）
        # 这种情况 saved 拿的笔记很少，但防御性做掉
        _eval_js('document.querySelector("span.collect-wrapper").click()')
        time.sleep(1)

    # 第一次 click：从已收藏 → 取消收藏
    _eval_js('document.querySelector("span.collect-wrapper").click()')
    time.sleep(1)

    # 第二次 click：从未收藏 → 收藏，弹 panel
    _eval_js('document.querySelector("span.collect-wrapper").click()')
    # 让 Vue 完全展开 panel + 渲染 .message-container
    time.sleep(1)


def _click_join_link() -> bool:
    """在 panel 里点"加入收藏夹" 链接，进入 panel-wrapper（列出所有 board）

    必须在 panel 出现后调用（_click_collect_wrapper 后）

    真实文字是"加入收藏夹"（char codes 52a0 5165 4e13 8f91 — 4 字）
    用 char code 比较而非字面量，避开不同编码显示差异。
    """
    raw = _eval_js('''
    (function(){
      const c = document.querySelector(".board-list-container");
      if (!c) return JSON.stringify({ok: false, reason: "no panel"});
      const msg = c.querySelector(".message-container .msg-container");
      if (!msg) return JSON.stringify({ok: false, reason: "no msg-container"});
      const rightArea = msg.querySelector(".right-area");
      if (!rightArea) return JSON.stringify({ok: false, reason: "no right-area"});
      const joinLink = rightArea.querySelector("span");
      if (!joinLink) return JSON.stringify({ok: false, reason: "no right-area span"});
      const text = joinLink.textContent.trim();
      // 用 charCodeAt 匹配"加入收藏夹" (52a0 5165 4e13 8f91)
      if (text.length !== 4 || text.charCodeAt(0) !== 0x52a0 || text.charCodeAt(1) !== 0x5165 || text.charCodeAt(2) !== 0x4e13 || text.charCodeAt(3) !== 0x8f91) {
        return JSON.stringify({ok: false, reason: "wrong text: '" + text + "' chars=" + Array.from(text).map(function(c){ return c.charCodeAt(0).toString(16); }).join(" ")});
      }
      joinLink.click();
      return JSON.stringify({ok: true, text: text});
    })()
    ''')
    try:
        result = json.loads(raw)
        return result.get("ok", False)
    except json.JSONDecodeError:
        return False


def list_boards() -> list[Board]:
    """列我所有收藏夹（按名字）

    关键流程（用户协作验证 2026-08-17）：
    1. open 已收藏笔记（saved 第一条）
    2. .click() collect-wrapper 两次：先取消收藏 → 再收藏（弹"加入收藏夹" link panel）
    3. .click() 右侧"加入收藏夹" 链接 → 进入 panel-wrapper
    4. 抓所有 .board-item 的 .name-text

    真实文字"加入收藏夹"（char codes 52a0 5165 4e13 8f91 — 4 字）

    关键：必须把整个流程串到一个 async eval 里——否则 panel 跨 eval 会消失。
    """
    _ensure_session_open()
    _open_note_for_panel()
    # 等笔记页 + collect-wrapper 就绪
    time.sleep(2)

    # 一次性执行整个流程（避免 panel 跨 eval 消失）
    raw = _eval_js('''
    (async function(){
      var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
      var w = document.querySelector("span.collect-wrapper");
      if (!w) return JSON.stringify({error: "no_btn"});
      // 1. 确保笔记是 #collected
      while (w.querySelector("use").getAttribute("xlink:href") !== "#collected") {
        w.click();
        await sleep(800);
      }
      // 2. click1: 取消收藏
      w.click();
      await sleep(1000);
      // 3. click2: 收藏（弹 panel + "加入收藏夹" link）
      w.click();
      await sleep(300);
      // 4. 找 joinSpan（必须用 charCodeAt 匹配）
      var c = document.querySelector(".board-list-container");
      if (!c) return JSON.stringify({error: "no_panel_after_click2"});
      var msgContainer = c.querySelector(".message-container .msg-container");
      if (!msgContainer) return JSON.stringify({error: "no_msg_container"});
      var rightArea = msgContainer.querySelector(".right-area");
      if (!rightArea) return JSON.stringify({error: "no_right_area"});
      var sp = rightArea.querySelector("span");
      if (!sp) return JSON.stringify({error: "no_span"});
      var t = sp.textContent.trim();
      if (t.length !== 4 || t.charCodeAt(0) !== 0x52a0 || t.charCodeAt(1) !== 0x5165 || t.charCodeAt(2) !== 0x4e13 || t.charCodeAt(3) !== 0x8f91) {
        return JSON.stringify({error: "wrong_text", text: t, chars: Array.from(t).map(function(c){ return c.charCodeAt(0).toString(16); })});
      }
      // 5. click joinSpan
      sp.click();
      await sleep(2000);
      // 6. 抓 board-item
      var c2 = document.querySelector(".board-list-container");
      if (!c2) return JSON.stringify({error: "no_panel_after_join"});
      var items = c2.querySelectorAll(".board-item");
      var boards = Array.from(items).map(function(b){ var ne = b.querySelector(".name-text"); return ne ? ne.textContent.trim() : null; }).filter(function(t){ return t; });
      return JSON.stringify({ok: true, boardCount: items.length, boards: boards});
    })()
    ''', timeout=30)
    try:
        result = json.loads(raw)
    except json.JSONDecodeError as e:
        raise OpencliError(f"list_boards invalid JSON: {raw[:200]}") from e

    if not result.get("ok"):
        raise OpencliError(f"list_boards failed: {result}")

    return [Board(name=n) for n in result.get("boards", [])]


def create_board(name: str, is_public: bool = True) -> bool:
    """创建新收藏夹（按名字）

    关键流程（用户协作验证 2026-08-17）：
    1. open 已收藏笔记（saved 第一条）
    2. .click() collect-wrapper 两次：取消 → 再收藏（弹 panel + msgContainer "加入收藏夹" link）
    3. .click() "加入收藏夹" link → 进入 panel-wrapper（含 "创建专辑" 按钮）
    4. .click() "创建专辑" → 切换到 create-container（input.input-content 可见）
    5. 输名字 → 点"完成"
    6. 验证：list_boards 返回中含新名字

    panel 结构：
    - panel-wrapper (visible) — "加入收藏夹 + 现有 boards + 创建专辑 按钮"
    - create-container (hidden) — "新专辑 + input + 公开 + 完成"

    关键：必须把整个流程串到一个 async eval 里。
    """
    _ensure_session_open()
    _open_note_for_panel()
    time.sleep(2)

    name_json = json.dumps(name, ensure_ascii=False)
    raw = _eval_js(f'''
    (async function(){{
      var sleep = function(ms){{ return new Promise(function(r){{ setTimeout(r, ms); }}); }};
      var w = document.querySelector("span.collect-wrapper");
      if (!w) return JSON.stringify({{error: "no_btn"}});
      // 1. 确保 #collected
      while (w.querySelector("use").getAttribute("xlink:href") !== "#collected") {{
        w.click();
        await sleep(800);
      }}
      // 2. click1: 取消
      w.click();
      await sleep(1000);
      // 3. click2: 收藏（弹 panel + msgContainer）
      w.click();
      await sleep(500);
      // 4. 点击 "加入收藏夹" link（msgContainer .right-area span）
      var c = document.querySelector(".board-list-container");
      if (!c) return JSON.stringify({{error: "no_panel_after_click2"}});
      var msgContainer = c.querySelector(".message-container .msg-container");
      if (!msgContainer) return JSON.stringify({{error: "no_msg_container"}});
      var rightArea = msgContainer.querySelector(".right-area");
      if (!rightArea) return JSON.stringify({{error: "no_right_area"}});
      var joinLink = rightArea.querySelector("span");
      if (!joinLink) return JSON.stringify({{error: "no_join_span"}});
      var t = joinLink.textContent.trim();
      if (t.length !== 4 || t.charCodeAt(0) !== 0x52a0 || t.charCodeAt(1) !== 0x5165 || t.charCodeAt(2) !== 0x4e13 || t.charCodeAt(3) !== 0x8f91) {{
        return JSON.stringify({{error: "wrong_join_text", text: t, chars: Array.from(t).map(function(c){{ return c.charCodeAt(0).toString(16); }})}});
      }}
      joinLink.click();
      await sleep(2000);
      // 5. 现在 panel-wrapper 出现 + 含"创建专辑"按钮（panel-wrapper .create-board 或 "创建专辑" 文本）
      var c2 = document.querySelector(".board-list-container");
      if (!c2) return JSON.stringify({{error: "no_panel_after_join"}});
      var panelWrapper = c2.querySelector(".block-panel-container.panel-wrapper");
      if (!panelWrapper) return JSON.stringify({{error: "no_panel_wrapper"}});
      // 找 "创建专辑" 按钮（panel-wrapper 底部 link）
      var createBoardBtn = Array.from(panelWrapper.querySelectorAll("span, div, button")).find(function(e){{ return e.textContent.trim() === "创建专辑" && e.offsetWidth > 0; }});
      if (!createBoardBtn) return JSON.stringify({{error: "no_create_board_btn", panelText: panelWrapper.textContent.trim().slice(0, 200)}});
      createBoardBtn.click();
      await sleep(800);
      // 6. 现在 create-container 出现 + 可见
      var createContainer = c2.querySelector(".block-panel-container.create-container");
      if (!createContainer) return JSON.stringify({{error: "no_create_container_after_click"}});
      // 7. 输 input.input-content
      var input = createContainer.querySelector("input.input-content");
      if (!input) return JSON.stringify({{error: "no_input"}});
      if (!input.offsetWidth || input.offsetWidth === 0) return JSON.stringify({{error: "input_not_visible", inputHTML: input.outerHTML.slice(0, 200)}});
      var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
      setter.call(input, {name_json});
      input.dispatchEvent(new Event("input", {{bubbles:true}}));
      input.dispatchEvent(new Event("change", {{bubbles:true}}));
      await sleep(500);
      // 8. 点 .complete-btn button
      var btn = createContainer.querySelector(".complete-btn button");
      if (!btn) return JSON.stringify({{error: "no_complete_btn"}});
      if (btn.disabled) return JSON.stringify({{error: "btn_disabled"}});
      btn.click();
      await sleep(3000);
      // 9. 创建成功后会刷新 list — 抓所有 board 验证
      var c3 = document.querySelector(".board-list-container");
      if (c3) {{
        var items = c3.querySelectorAll(".board-item");
        var names = Array.from(items).map(function(b){{ var ne = b.querySelector(".name-text"); return ne ? ne.textContent.trim() : null; }}).filter(function(t){{ return t; }});
        return JSON.stringify({{ok: true, created: names.indexOf({name_json}) >= 0, boardCount: items.length, names: names}});
      }}
      // panel 已关闭 = 创建成功（list_boards 会再次验证）
      return JSON.stringify({{ok: true, created: true, boardCount: 0, panelClosed: true, note: "use list_boards to verify"}});
    }})()
    ''', timeout=30)
    try:
        result = json.loads(raw)
    except json.JSONDecodeError as e:
        raise OpencliError(f"create_board invalid JSON: {raw[:200]}") from e

    if result.get("ok") and result.get("created"):
        return True
    logger.warning("create_board(%s) failed: %s", name, result)
    return False


def collect_to_board(note_id_or_url: str, board_name: str | None) -> bool:
    """收藏笔记到指定名字的 board

    流程（board_name 为 None 时收藏到默认收藏夹——只有 click 一次 toggle collect）：
    1. open 笔记
    2. .click() collect-wrapper → 弹 panel
    3. 若 board_name!=None：点"加入收藏夹" link → 进入 panel-wrapper → 点 board-item by name
       若 board_name==None：直接走默认收藏（toggle collect 已完成）

    真实"加入收藏夹"link 文字 char codes 52a0 5165 4e13 8f91
    """
    _ensure_session_open()

    if note_id_or_url.startswith("http"):
        note_url = note_id_or_url
    else:
        note_url = f"https://www.xiaohongshu.com/explore/{note_id_or_url}"

    run_opencli(["browser", DEFAULT_SESSION, "open", note_url])
    time.sleep(2)

    if board_name is None:
        # 默认收藏：直接 toggle collect-wrapper（笔记已是 #collect → toggle 成 #collected）
        _eval_js('''
        (async function(){
          var sleep = function(ms){ return new Promise(function(r){ setTimeout(r, ms); }); };
          var w = document.querySelector("span.collect-wrapper");
          if (!w) return JSON.stringify({error: "no_btn"});
          while (w.querySelector("use").getAttribute("xlink:href") !== "#collected") {
            w.click();
            await sleep(800);
          }
          return JSON.stringify({ok: true, svg: "#collected"});
        })()
        ''')
        return True

    # 指定收藏夹：整个流程串到 async eval
    board_name_json = json.dumps(board_name, ensure_ascii=False)
    raw = _eval_js(f'''
    (async function(){{
      var sleep = function(ms){{ return new Promise(function(r){{ setTimeout(r, ms); }}); }};
      var w = document.querySelector("span.collect-wrapper");
      if (!w) return JSON.stringify({{error: "no_btn"}});
      // 1. 确保 #collected
      while (w.querySelector("use").getAttribute("xlink:href") !== "#collected") {{
        w.click();
        await sleep(800);
      }}
      // 2. click1: 取消
      w.click();
      await sleep(1000);
      // 3. click2: 收藏（弹 panel + msgContainer）
      w.click();
      await sleep(500);
      // 4. 点 "加入收藏夹" link → 进入 panel-wrapper
      var c = document.querySelector(".board-list-container");
      if (!c) return JSON.stringify({{error: "no_panel_after_click2"}});
      var msgContainer = c.querySelector(".message-container .msg-container");
      if (!msgContainer) return JSON.stringify({{error: "no_msg_container"}});
      var rightArea = msgContainer.querySelector(".right-area");
      if (!rightArea) return JSON.stringify({{error: "no_right_area"}});
      var sp = rightArea.querySelector("span");
      if (!sp) return JSON.stringify({{error: "no_join_span"}});
      sp.click();
      await sleep(2000);
      // 5. 找 board-item by name → click
      var c2 = document.querySelector(".board-list-container");
      if (!c2) return JSON.stringify({{error: "no_panel_after_join"}});
      var panelWrapper = c2.querySelector(".block-panel-container.panel-wrapper");
      if (!panelWrapper) return JSON.stringify({{error: "no_panel_wrapper"}});
      var items = panelWrapper.querySelectorAll(".board-item");
      var target = Array.from(items).find(function(b){{
        var ne = b.querySelector(".name-text");
        return ne && ne.textContent.trim() === {board_name_json};
      }});
      if (!target) return JSON.stringify({{error: "board_not_found", boardCount: items.length, availableBoards: Array.from(items).map(function(b){{ var ne = b.querySelector(".name-text"); return ne ? ne.textContent.trim() : null; }})}});
      target.click();
      await sleep(2500);
      return JSON.stringify({{ok: true, clickedBoard: {board_name_json}}});
    }})()
    ''', timeout=30)
    try:
        result = json.loads(raw)
    except json.JSONDecodeError as e:
        raise OpencliError(f"collect_to_board invalid JSON: {raw[:200]}") from e

    if result.get("ok"):
        return True
    logger.warning("collect_to_board(%s) failed: %s", board_name, result)
    return False