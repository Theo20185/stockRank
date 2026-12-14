import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { RegimeDot } from "./RegimeDot.js";

describe("<RegimeDot />", () => {
  it("renders a green dot with screen-reader text for risk-on", () => {
    const { container } = render(<RegimeDot state="risk-on" />);
    const dot = container.querySelector(".regime-dot");
    expect(dot).not.toBeNull();
    expect(dot!.className).toContain("regime-dot--on");
    expect(dot).toHaveAttribute("aria-hidden", "true");
    // The state is text for assistive tech, never color alone.
    expect(screen.getByText("Risk On")).toHaveClass("visually-hidden");
  });

  it("renders a red dot with screen-reader text for risk-off", () => {
    const { container } = render(<RegimeDot state="risk-off" />);
    expect(container.querySelector(".regime-dot--off")).not.toBeNull();
    expect(screen.getByText("Risk Off")).toHaveClass("visually-hidden");
  });

  it("renders nothing when the state is unknown", () => {
    const { container } = render(<RegimeDot state={null} />);
    expect(container.innerHTML).toBe("");
  });
});
