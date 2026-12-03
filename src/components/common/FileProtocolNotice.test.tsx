import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FileProtocolNotice } from "./FileProtocolNotice";

describe("FileProtocolNotice", () => {
  it("explains that the app must be served over HTTP(S)", () => {
    render(<FileProtocolNotice />);
    expect(screen.getByText("The dashboard cannot run from a local file")).toBeInTheDocument();
    expect(screen.getByText(/Serve it over HTTP\(S\) instead/)).toBeInTheDocument();
  });
});
