import { readWhen, readWork } from "../src/lib/read-work";

const BOARD = [
  { id: "p", full_name: "Priya Nair" },
  { id: "m", full_name: "Marcus Webb" },
  { id: "r1", full_name: "Raj Malhotra" },
  { id: "r2", full_name: "Raj Kumar" },
];
const SATURDAY = new Date(2026, 11, 26, 15);
const read = (said: string) => {
  const { title, owner_board_member_id: owner, due_date: due } = readWork(said, BOARD, SATURDAY);
  return [title, owner, due];
};

it.each([
  ["For Priya to send the revised forecast by Friday", ["Send the revised forecast", "p", "2027-01-01"]],
  ["Send the pricing memo for Marcus due 2027-01-05", ["Send the pricing memo", "m", "2027-01-05"]],
  ["Priya Nair will hire a controller by Jan 15th", ["Hire a controller", "p", "2027-01-15"]],
  ["Book the venue on 3 March 2027", ["Book the venue", undefined, "2027-03-03"]],
  ["Close the round in 2 weeks", ["Close the round", undefined, "2027-01-09"]],
  ["Call the auditor tomorrow", ["Call the auditor", undefined, "2026-12-27"]],
  ["Ship it by Saturday", ["Ship it", undefined, "2027-01-02"]],
])("reads %s", (said, parts) => expect(read(said)).toEqual(parts));

it("says who was named and is not on the board, so the form can", () => {
  expect(readWork("For Rajesh Kumar: Billing pipeline remediation", BOARD)).toMatchObject({ title: "Billing pipeline remediation", stranger: "Rajesh Kumar" });
  expect(readWork("For Dana to sign the lease", BOARD)).toMatchObject({ title: "Sign the lease", stranger: "Dana" });
  expect(readWork("For Raj to sign the lease", BOARD).stranger).toBeUndefined();
});

it.each([
  ["For Raj to sign the lease", ["For Raj to sign the lease", undefined, undefined]], // two of them
  ["Send the forecast by Feb 30", ["Send the forecast by Feb 30", undefined, undefined]], // no such day
  ["Plan the March offsite", ["Plan the March offsite", undefined, undefined]],
  ["Prepare to raise", ["Prepare to raise", undefined, undefined]],
  ["", ["", undefined, undefined]],
])("does not guess at %s", (said, parts) => expect(read(said)).toEqual(parts));

it.each([
  ["for January 15 at 3pm", { date: "2027-01-15", start: "15:00" }],
  ["with the investors next Friday at 9:30", { date: "2027-01-01", start: "09:30" }],
  ["on 2027-02-01 at 12am", { date: "2027-02-01", start: "00:00" }],
  ["at 3", { date: undefined, start: undefined }], // which 3?
  ["sometime in spring at 25:00", { date: undefined, start: undefined }],
])("reads when: %s", (said, when) => expect(readWhen(said, SATURDAY)).toEqual(when));
