import assert from "node:assert/strict";
import { Session } from "../build/site/src/session.js";

export async function checkImportOrder(page) {
  const makeScorebook = (bat) => {
    const session = new Session({
      version: 1, profile: "icc-men-t20i-2026-10", competition: "Import order", venue: "Fixture",
      teams: [{name:"A", squad:[], eleven:[]}, {name:"B", squad:[], eleven:[]}],
      first: 0, limit: 120, method: "manual", rating: "full-member",
      source: {kind: "worked-example", reference: "Browser import regression"}
    });
    session.apply({kind:"append", event:{type:"start"}});
    session.apply({kind:"append", event:{type:"delivery", bat}});
    return Buffer.from(JSON.stringify(session.export()));
  };
  await page.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = async function() {
      if (this.name === "first.json") {
        await new Promise(resolve => { window.releaseOlderScorebook = resolve; });
      }
      const contents = await read.call(this);
      if (this.name === "first.json") window.olderScorebookRead = true;
      return contents;
    };
  });
  const importBook = async (name, bat) => {
    const choosing = page.waitForEvent("filechooser");
    await page.getByRole("button", {name:"Import", exact:true}).click();
    await (await choosing).setFiles({name, mimeType:"application/json", buffer:makeScorebook(bat)});
  };
  // Hold the actual file contents so the earlier import finishes second.
  await importBook("first.json", 1);
  await page.waitForFunction(() => typeof window.releaseOlderScorebook === "function");
  await importBook("second.json", 4);
  await page.getByText("4/0", {exact:true}).waitFor();
  await page.evaluate(async () => {
    window.releaseOlderScorebook();
  });
  await page.waitForFunction(() => window.olderScorebookRead === true);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  assert.equal(await page.locator("#score").textContent(), "4/0", "the older scorebook must not replace the newer import");
}
