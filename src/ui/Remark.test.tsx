// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RemarkShot } from "./Remark";
import { setLang } from "../lib/i18n";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  setLang("zh");
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  vi.restoreAllMocks();
});

function mockModal() {
  const showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  });
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    writable: true,
    value: showModal,
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    writable: true,
    value: function (this: HTMLDialogElement) {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    },
  });
  return showModal;
}

function openShot() {
  const button = host.querySelector("button[aria-label='放大这张屏幕截图']");
  expect(button).not.toBeNull();
  act(() => {
    button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

describe("screenshot lightbox", () => {
  it("opens one native top-layer dialog from inside an animated card", () => {
    const showModal = mockModal();
    act(() => {
      root.render(
        <StrictMode>
          <div className="card anim-rise">
            <RemarkShot url="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" text="a frame" />
          </div>
        </StrictMode>,
      );
    });
    openShot();
    expect(showModal).toHaveBeenCalledOnce();
    const dialogs = document.querySelectorAll("[data-screenshot-lightbox]");
    expect(dialogs).toHaveLength(1);
    expect((dialogs[0] as HTMLDialogElement).open).toBe(true);
    expect(dialogs[0].getAttribute("aria-modal")).toBeNull();
  });

  it("keeps the same single dialog when another screenshot arrives", () => {
    mockModal();
    const render = (text: string) => {
      root.render(
        <RemarkShot
          url={`data:image/svg+xml;utf8,<svg>${text}</svg>`}
          text={text}
          focus={{ x: 0.2, y: 0.3, w: 0.2, h: 0.2 }}
        />,
      );
    };
    act(() => render("first"));
    openShot();
    act(() => render("second, arriving live"));
    expect(document.querySelectorAll("[data-screenshot-lightbox]")).toHaveLength(1);
    expect(document.querySelector("[data-screenshot-lightbox] figcaption")?.textContent).toBe(
      "second, arriving live",
    );
  });

  it("uses a portal outside the card on older browsers without showModal", () => {
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      writable: true,
      value: undefined,
    });
    const close = vi.fn();
    Object.defineProperty(HTMLDialogElement.prototype, "close", {
      configurable: true,
      writable: true,
      value: close,
    });
    act(() => {
      root.render(
        <div style={{ transform: "translateY(16px)" }}>
          <RemarkShot url="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" text="fallback" />
        </div>,
      );
    });
    openShot();
    const dialog = document.querySelector("[data-screenshot-lightbox]");
    expect(dialog?.parentElement).toBe(document.body);
    expect(dialog).not.toEqual(host.querySelector("[data-screenshot-lightbox]"));
    expect(dialog?.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("关闭");
  });
});

declare global {
  // React's test environment flag used by jsdom-based component tests.
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
