import { readableTitle } from "../src/lib/utils";

it.each([
  ["board_pack_q3.pdf", "Board pack Q3"],
  ["compensation_review_CONFIDENTIAL", "Compensation review confidential"],
  ["Q3 board_pack.pdf", "Q3 board_pack.pdf"], // somebody wrote this one
  ["Forecast", "Forecast"],
  ["v2.1", "v2.1"],
  ["_", "_"],
])("%s reads as %s", (title, shown) => expect(readableTitle(title)).toBe(shown));
