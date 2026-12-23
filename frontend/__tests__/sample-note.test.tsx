import { readFileSync } from "fs";
import { join } from "path";
import { render, screen } from "@testing-library/react";
import { ApprovedFacts } from "../src/app/dashboard/approved-facts";
import { GraphQualityPanel } from "../src/app/dashboard/graph-quality";
import { InstitutionalMemoryBand } from "../src/app/dashboard/institutional-memory-band";
import { MemoryGrowth } from "../src/app/dashboard/memory-growth";
import { MemoryHealth } from "../src/app/dashboard/memory-health";
import { insightsOf } from "../src/lib/insights";
import { toGraphView } from "../src/lib/graph";
import { response } from "../test-support/graph-response";

const NOTE = /Sample data from a made-up company, not from your workspace/;
const empty = insightsOf(
  toGraphView(response({ documents: [], entities: [], relationships: [], total_entities: 0, total_relationships: 0 }))
);

describe("only what is still measured on the sample corpus says so", () => {
  it("labels the graph-quality figures", () => {
    render(<GraphQualityPanel quality={empty.quality} />);
    expect(screen.getByText(NOTE)).toBeInTheDocument();
  });

  it("does not label the live tiles, and gives an empty workspace no invented figure", () => {
    render(
      <>
        <ApprovedFacts facts={empty.approvedFacts} />
        <InstitutionalMemoryBand memory={empty.memory} />
        <MemoryHealth memory={empty.memory} reviewVelocity={null} statusSegments={[]} />
        <MemoryGrowth growth={empty.memoryGrowth} />
      </>
    );
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    expect(screen.queryByText(/100%/)).not.toBeInTheDocument();
    expect(screen.getByText(/No approved facts about/)).toBeInTheDocument();
    expect(screen.getByText(/Charted once two documents/)).toBeInTheDocument();
  });

  it("puts no stored sentence in the daily brief", () => {
    expect(readFileSync(join(__dirname, "../src/lib/insights.ts"), "utf8")).not.toMatch(/dailyBrief/);
  });
});
