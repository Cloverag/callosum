import { readFileSync } from "fs";
import { join } from "path";
import { render, screen } from "@testing-library/react";
import { ApprovedFacts } from "../src/app/dashboard/approved-facts";
import { InstitutionalMemoryBand } from "../src/app/dashboard/institutional-memory-band";

const NOTE = /Sample data from a made-up company, not from your workspace/;

describe("surfaces built from the sample corpus say so", () => {
  it("labels the dashboard's facts and memory figures", () => {
    render(<ApprovedFacts facts={[]} />);
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    render(<InstitutionalMemoryBand memory={null} />);
    expect(screen.getAllByText(NOTE)).toHaveLength(2);
  });

  // Every file that reads a sample module must carry the note, or be a part of one that does.
  it.each(["app/memory/page.tsx", "components/AssistantRail.tsx"])("labels %s", (file) => {
    expect(readFileSync(join(__dirname, "../src", file), "utf8")).toContain("<SampleNote");
  });

  it("puts no stored sentence in the daily brief", () => {
    expect(readFileSync(join(__dirname, "../src/lib/insights.ts"), "utf8")).not.toMatch(/dailyBrief/);
  });
});
