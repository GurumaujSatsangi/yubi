// Generates one narration clip per scene with an OpenAI-compatible TTS endpoint.
// Usage: node --env-file=.env scripts/video/tts.mjs <outDir> [id,id,...]
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
const out = process.argv[2] ?? "scripts/video/audio";
mkdirSync(out, { recursive: true });
const scenes = JSON.parse(readFileSync(new URL("./narration.json", import.meta.url), "utf8"));
const only = process.argv[3]?.split(","); // optional: regenerate only these scene ids
for (const s of scenes.filter((x) => !only || only.includes(x.id))) {
  const res = await fetch(`${process.env.LLM_BASE_URL}/audio/speech`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.LLM_API_KEY}` },
    body: JSON.stringify({ model: "gpt-4o-mini-tts", voice: "coral", input: s.text, response_format: "mp3",
      instructions: "Clear, confident product-explainer voice. Brisk, energetic pace, about 165 words per minute, with short pauses." , speed: 1.12 }),
  });
  if (!res.ok) throw new Error(`${s.id}: HTTP ${res.status} ${await res.text()}`);
  writeFileSync(`${out}/${s.id}.mp3`, Buffer.from(await res.arrayBuffer()));
  console.log("ok", s.id);
}
