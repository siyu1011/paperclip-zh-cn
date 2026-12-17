import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { startEngine, stopEngine } from "../src/ui/engine";
import { zhCnDictionary } from "../src/ui/dictionary/zh-cn";

function wait(ms = 40) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("完整词典集成", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    window.localStorage.clear();
  });
  afterEach(() => {
    stopEngine(false);
  });

  it("词典规模达到完整汉化水平", () => {
    expect(Object.keys(zhCnDictionary).length).toBeGreaterThan(7000);
    expect(zhCnDictionary["New issue"]).toBeTruthy();
    expect(zhCnDictionary["Agents"]).toBe("智能体");
    expect(zhCnDictionary["Routines"]).toBe("例行任务");
  });

  it("真实界面文案 + 属性 + 动态数量模板均可翻译", async () => {
    document.body.innerHTML = `
      <nav>
        <button>New issue</button>
        <span>Issues</span><span>Routines</span><span>Agents</span>
        <input placeholder="Search tasks or IDs…" title="Settings" />
        <button aria-label="Cancel">Save</button>
      </nav>
      <div id="dyn"></div>
    `;
    startEngine({ dictionary: zhCnDictionary });
    await wait();
    expect(document.querySelector("button")!.textContent).toBe("新建任务");
    const spans = [...document.querySelectorAll("span")].map((s) => s.textContent);
    expect(spans).toEqual(["任务", "例行任务", "智能体"]);
    expect(document.querySelector("input")!.getAttribute("placeholder")).toBe("搜索任务或 ID...");
    expect(document.querySelector("input")!.getAttribute("title")).toBe("设置");
    expect(document.querySelector("button[aria-label]")!.getAttribute("aria-label")).toBe("取消");
    expect(document.querySelector("button[aria-label]")!.textContent).toBe("保存");

    document.getElementById("dyn")!.textContent = "12 issues";
    await wait();
    expect(document.getElementById("dyn")!.textContent).toBe("12 个任务");
  });

  it("跳过用户输入区域不误伤", async () => {
    document.body.innerHTML = `
      <div contenteditable="true">Save</div>
      <textarea>Save</textarea>
      <div data-zh-skip>Settings</div>
      <p>Save</p>
    `;
    startEngine({ dictionary: zhCnDictionary });
    await wait();
    expect(document.querySelector('[contenteditable="true"]')!.textContent).toBe("Save");
    expect(document.querySelector("textarea")!.value || document.querySelector("textarea")!.textContent).toBe("Save");
    expect(document.querySelector("[data-zh-skip]")!.textContent).toBe("Settings");
    expect(document.querySelector("p")!.textContent).toBe("保存");
  });
});
