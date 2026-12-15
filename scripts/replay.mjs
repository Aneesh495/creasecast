import { readFile } from "node:fs/promises";
import { importReplay } from "../build/site/src/replay.js";
import { forecast, parseModel } from "../build/site/src/forecast.js";

const root = process.argv[2] ?? "build/replays";
for (const format of ["Test", "ODI", "T20I"]) {
  let archive;
  try {
    archive = importReplay(JSON.parse(await readFile(`${root}/${format}.json`, "utf8")));
  } catch (error) {
    if (error.code === "ENOENT") {
      console.error(`replay archive not found: ${root}/${format}.json`);
      process.exit(1);
    }
    if (error instanceof SyntaxError) {
      console.error(`replay archive is not valid JSON: ${root}/${format}.json`);
      process.exit(1);
    }
    throw error;
  }
  if (archive.format !== format) {
    console.error(`replay archive format mismatch: ${root}/${format}.json (expected ${format}, found ${archive.format})`);
    process.exit(1);
  }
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
