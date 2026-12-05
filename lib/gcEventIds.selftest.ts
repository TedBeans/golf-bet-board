import { gcEventIdFor, GC_EVENT_IDS } from "./gcEventIds";
let fails = 0;
function eq(label: string, got: string | null, want: string | null) {
  if (got !== want) { fails++; console.error(`FAIL ${label}: got ${got}, want ${want}`); }
}
const NED = GC_EVENT_IDS["Nedbank Golf Challenge in honour of Gary Player"].id;
const eid = (n: string) => GC_EVENT_IDS[n].id;
eq("exact", gcEventIdFor("Capital.com Australian Open"), eid("Capital.com Australian Open"));
eq("nedbank short, dates", gcEventIdFor("Nedbank Championship", { startDate: "2026-12-03", endDate: "2026-12-06" }), NED);
eq("nedbank short, no dates", gcEventIdFor("Nedbank Championship"), NED);
eq("nedbank wrong dates", gcEventIdFor("Nedbank Championship", { startDate: "2027-05-01", endDate: "2027-05-04" }), null);
eq("dunhill by date (dec)", gcEventIdFor("Alfred Dunhill Championship", { startDate: "2026-12-10", endDate: "2026-12-13" }) , eid("Alfred Dunhill Championship"));
eq("bmw pga exact", gcEventIdFor("BMW PGA Championship"), eid("BMW PGA Championship"));
eq("bmw pga variant keeps its dates", gcEventIdFor("BMW PGA Championship 2027", { startDate: GC_EVENT_IDS["BMW PGA Championship"].start, endDate: GC_EVENT_IDS["BMW PGA Championship"].end }), eid("BMW PGA Championship"));
eq("sponsor dropped", gcEventIdFor("Dubai Desert Classic", { startDate: GC_EVENT_IDS["Hero Dubai Desert Classic"].start, endDate: GC_EVENT_IDS["Hero Dubai Desert Classic"].end }), eid("Hero Dubai Desert Classic"));
eq("unknown", gcEventIdFor("Totally Made Up Open"), null);
eq("no id (portugal)", gcEventIdFor("Open de Portugal"), null);
if (fails) process.exit(1);
console.log("gcEventIds selftest: all assertions passed");
