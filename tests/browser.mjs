import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { access, mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { chromium } from "playwright-core";
import { checkImportOrder } from "./import-order.mjs";

async function availablePort() {
  const finder = createServer();
  await new Promise(resolve => finder.listen(0,"127.0.0.1",resolve));
  const { port } = finder.address();
  await new Promise(resolve => finder.close(resolve));
  return port;
}

const rulesOnly = process.argv.includes("--rules-only");
const destination = process.env.CREASECAST_BROWSER_OUT ?? "build/browser";
await mkdir(destination,{recursive:true});
const port = await availablePort();
const server = spawn(process.env.PYTHON ?? "python3",["python/serve.py","--port",String(port),"--host","127.0.0.1"],{stdio:"ignore"});
const origin = `http://127.0.0.1:${port}`;
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
let executablePath = process.env.CHROME_BIN;
if (!executablePath) {
  try { await access(chrome); executablePath = chrome; } catch { /* Use Playwright's installed Chromium. */ }
}
let browser;
const checks = [];
const consoleErrors = [];
const expectText = async (page, id, expected) => {
  await page.locator(id).filter({hasText:expected}).waitFor({timeout:5000});
  const actual = await page.locator(id).textContent();
  assert.match(actual ?? "", expected instanceof RegExp ? expected : new RegExp(`^${expected}$`), id);
};
async function boot(page) {
  page.on("pageerror", error => consoleErrors.push(error.message));
  await page.goto(origin);
  await page.waitForSelector("body[data-ready=true]");
}
async function take(page,file) {
  await page.screenshot({path:`${destination}/${file}.png`,fullPage:true,animations:"disabled"});
}
try {
  for (let attempts = 0; attempts < 25; attempts++) {
    try { if ((await fetch(origin)).ok) break; } catch { /* Wait for the bounded server start. */ }
    await new Promise(resolve => setTimeout(resolve,100));
  }
  browser = await chromium.launch({ executablePath, headless:true });
  const desktop = await browser.newContext({viewport:{width:1440,height:1050},acceptDownloads:true});
  await desktop.tracing.start({screenshots:true,snapshots:true});
  const page = await desktop.newPage();
  await boot(page);
  await expectText(page,"#target","218");
  await expectText(page,"#score","40/1");
  await take(page,"rain-first-cut");
  if (!rulesOnly) {
    await page.getByRole("button",{name:"Compare cuts",exact:true}).click();
    await page.getByRole("button",{name:"Preview",exact:true}).click();
    await expectText(page,"#dialog-status",/simulated chase win/);
    await take(page,"dry-scenarios");
    await page.keyboard.press("Escape");
    await expectText(page,"#target","218");
  }
  await page.locator("#cursor").evaluate(element => {element.value="436";element.dispatchEvent(new Event("input",{bubbles:true}));});
  await expectText(page,"#target","209");
  await page.getByRole("button",{name:"Latest",exact:true}).click();
  await expectText(page,"#stopped-par","159");
  await expectText(page,"#score-status",/Team 1 won by 5 runs/);
  await expectText(page,"#forecast-badge","Observed result");
  await take(page,"rain-outcome");
  checks.push("Browser arithmetic matched 218, 209 and 159, with recorded result separated from the model.");

  if (!rulesOnly) {
    await page.getByRole("button",{name:"Archive",exact:true}).click();
    await page.locator(".archive-match").filter({hasText:"T20I"}).getByRole("button",{name:"Open replay"}).click();
    await expectText(page,"#format-label","T20I");
    await expectText(page,"#source-label","Archived match");
    await page.getByRole("button",{name:"Archive",exact:true}).click();
    await page.locator(".archive-match").filter({hasText:"Test"}).getByRole("button",{name:"Open replay"}).click();
    await expectText(page,"#format-label","Test");
    await expectText(page,"#forecast-badge","Calibrated archive");
    assert.equal(await page.locator("meter[aria-label='Draw']").count(),1);
    assert.ok(Number(await page.locator("meter[aria-label='Draw']").getAttribute("value")) > 0);
    await take(page,"test-replay");
    await page.getByRole("button",{name:"Inspect sources"}).click();
    await expectText(page,"#dialog-fields",/Test-temporal-19/);
    await page.keyboard.press("Escape");
    await page.getByRole("button",{name:"Latest",exact:true}).click();
    await expectText(page,"#score-status","draw");
    await expectText(page,"#forecast-badge","Observed result");
    assert.equal(Number(await page.locator("meter[aria-label='Draw']").getAttribute("value")),1);
    checks.push("Archived Test replay displayed a calibrated draw probability and then the observed draw.");
    await page.getByRole("button",{name:"Calibration",exact:true}).click();
    await expectText(page,"#audit-content",/66 evaluated fits/);
    await take(page,"calibration");


    await page.getByRole("button",{name:"Archive",exact:true}).click();
    await expectText(page,"#archive-summary",/10,088 matches/);
    assert.equal(await page.locator(".archive-result").count(),18);
    await page.getByRole("button",{name:"Next results"}).click();
    await expectText(page,"#archive-summary",/page 2 /);
    await page.getByLabel("Teams, venue, date or match ID").fill("63963");
    await expectText(page,"#archive-summary",/1 match/);
    await page.getByRole("button",{name:"Open match 63963"}).click();
    await expectText(page,"#format-label","Test");
    await expectText(page,"#forecast-badge","Unavailable");
    await expectText(page,"#forecast-detail",/predates/);
    await page.getByRole("button",{name:"Archive",exact:true}).click();
    await page.getByLabel("Teams, venue, date or match ID").fill("1535657");
    await page.getByLabel("Archive format").selectOption("ODI");
    await page.getByLabel("Archive category").selectOption("women");
    await page.getByRole("button",{name:"Open match 1535657"}).click();
    await expectText(page,"#format-label","ODI");
    await expectText(page,"#forecast-detail",/cohort/);
    await page.getByRole("button",{name:"Archive",exact:true}).click();
    await page.getByLabel("Archive format").selectOption("");
    await page.getByLabel("Archive category").selectOption("");
    await page.getByLabel("Teams, venue, date or match ID").fill("1505123");
    await page.getByRole("button",{name:"Open match 1505123"}).click();
    await page.getByRole("button",{name:"Latest",exact:true}).click();
    await expectText(page,"#score-status","West Indies won in the Super Over");
    await expectText(page,"#forecast-badge","Observed result");
    await page.getByRole("button",{name:"Scorebook",exact:true}).click();
    await expectText(page,"#score","154/6");
    checks.push("Catalog pagination, category and format search, pre-calibration suppression, and an adjudicated archived Super Over.");
  }

  const mobile = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,acceptDownloads:true});
  const small = await mobile.newPage();
  await boot(small);
  await small.getByRole("button",{name:"New match",exact:true}).click();
  await small.keyboard.press("Escape");
  assert.equal(await small.locator("dialog").isVisible(),false);
  assert.equal(await small.locator("#new-match").evaluate(node => node === document.activeElement),true);
  await small.getByRole("button",{name:"New match",exact:true}).click();
  await small.getByLabel("Conditions",{exact:true}).selectOption("icc-men-t20i-2026-10");
  await small.getByLabel("Team A",{exact:true}).fill("England");
  await small.getByLabel("Team B",{exact:true}).fill("Ireland");
  await small.getByRole("button",{name:"Save",exact:true}).click();
  await expectText(small,"#format-label","T20I");
  await small.getByRole("button",{name:"4",exact:true}).click();
  await small.getByRole("button",{name:"Extras or wicket"}).click();
  await small.getByLabel("Wides",{exact:true}).fill("2");
  await small.getByRole("button",{name:"Preview",exact:true}).click();
  await expectText(small,"#dialog-status",/6\/0 after 0.1 overs/);
  await small.getByRole("button",{name:"Save",exact:true}).click();
  await expectText(small,"#score","6/0");
  await small.reload();
  await small.waitForSelector("body[data-ready=true]");
  await expectText(small,"#score","6/0");
  await small.getByRole("button",{name:"Correct delivery",exact:true}).click();
  await small.getByLabel("Wides",{exact:true}).fill("1");
  await small.getByLabel("Correction reason",{exact:true}).fill("Overthrow was not completed");
  await small.getByRole("button",{name:"Save",exact:true}).click();
  await expectText(small,"#score","5/0");
  await small.getByRole("button",{name:"Record rain",exact:true}).click();
  await small.getByLabel("New total overs",{exact:true}).fill("16");
  await small.getByLabel("Reason or official source",{exact:true}).fill("Rain delay");
  await small.getByRole("button",{name:"Preview",exact:true}).click();
  await expectText(small,"#dialog-status",/16.0 allocated/);
  await take(small,"mobile-rain-wizard");
  await small.getByRole("button",{name:"Save",exact:true}).click();
  await expectText(small,"#score-overs",/0.1 \/ 16.0 overs/);
  await expectText(small,"#forecast-badge","Unavailable");
  const fits = await small.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  assert.equal(fits,true,"Horizontal mobile overflow");
  const download = small.waitForEvent("download");
  await small.getByRole("button",{name:"Export",exact:true}).click();
  const exported = await download;
  assert.equal(exported.suggestedFilename(),"creasecast-session.json");
  await exported.saveAs(`${destination}/manual-session.json`);
  await small.locator("#file").setInputFiles(`${destination}/manual-session.json`);
  await expectText(small,"#notice",/Session imported/);
  checks.push("Mobile scoring, keyboard dismissal, correction, persistence, rain preview, export, import and unavailable forecast.");
  await take(small,"mobile-scorebook");
  await small.getByRole("button",{name:"Innings and clock",exact:true}).click();
  await small.getByLabel("Decision",{exact:true}).selectOption("lineup");
  await small.getByLabel("Team",{exact:true}).selectOption("0");
  await small.getByLabel("Confirmed XI (comma-separated)",{exact:true}).fill(Array.from({length:11},(_,i)=>`Player ${i+1}`).join(", "));
  await small.getByLabel("Decision note or source",{exact:true}).fill("Demonstration team sheet");
  await small.getByRole("button",{name:"Save",exact:true}).click();
  await small.getByRole("button",{name:"Inspect sources"}).click();
  await expectText(small,"#dialog-fields",/Demonstration team sheet/);
  await small.keyboard.press("Escape");
  await small.getByRole("button",{name:"Previous",exact:true}).click();
  await small.getByRole("button",{name:"Inspect sources"}).click();
  await expectText(small,"#dialog-fields",/England XI.*Missing XI/s);
  await small.keyboard.press("Escape");
  checks.push("Confirmed lineup becomes visible at its own event and stays absent from earlier positions.");
  const concurrent = await desktop.newPage();
  await boot(concurrent);
  try { await checkImportOrder(concurrent); } finally { await concurrent.close(); }
  checks.push("A slower scorebook file cannot overwrite a newer import.");
  assert.deepEqual(consoleErrors,[]);
  await desktop.tracing.stop({path:`${destination}/desktop-trace.zip`});
} finally {
  await browser?.close();
  server.kill();
  await writeFile(`${destination}/CHECKS.json`,JSON.stringify({checks,consoleErrors},null,2));
}
console.log(checks.join("\n"));
