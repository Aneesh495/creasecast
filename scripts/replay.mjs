import { readFile } from "node:fs/promises";
import { importReplay } from "../build/site/src/replay.js";
import { forecast, parseModel } from "../build/site/src/forecast.js";

const root = process.argv[2] ?? "build/replays";
for (const format of ["Test", "ODI", "T20I"]) {
  const archive = importReplay(JSON.parse(await readFile(`${root}/${format}.json`, "utf8")));
  let model;
  try {
    model = parseModel(JSON.parse(await readFile(`build/site/local/model-${format}.json`, "utf8")), format);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const checkpoint = archive.frames[Math.floor(archive.frames.length / 2)];
  const terminal = archive.frames.at(-1);
  console.log(JSON.stringify({ format, name: archive.title, date: archive.date, replay: archive.source, events: archive.frames.length,
    checkpoint: { score: checkpoint.position.runs, wickets: checkpoint.position.wickets, forecast: forecast(checkpoint.position,model) },
    terminal: { text: terminal.text, forecast: forecast(terminal.position,model) } }));
}
