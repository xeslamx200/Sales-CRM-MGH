import test from "node:test";
import assert from "node:assert/strict";
import { firstVisiblePage } from "../../src/lib/landing.ts";

test("the CRM opens on the first page the sidebar shows", () => {
  assert.equal(firstVisiblePage([]), "/");
  assert.equal(firstVisiblePage(["/"]), "/inbox");
  // a role that only keeps the tasks page
  assert.equal(firstVisiblePage(["/", "/bookings", "/contacts", "/inbox", "/leads", "/performance", "/reports", "/workshops"]), "/tasks");
  assert.equal(firstVisiblePage(["/", "/inbox"]), "/leads");
  assert.equal(firstVisiblePage(["/", "/inbox", "/leads", "/contacts", "/bookings", "/workshops", "/performance", "/tasks", "/reports"]), "/profile");
});
