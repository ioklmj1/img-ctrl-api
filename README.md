# /img-ctrl-api

A Claude-orchestrated image editing skill. Watermark-free, 4K, material-aware.

Built as a [Claude Code](https://claude.ai/code) skill. Powered by Opus 4.7 for reasoning and QC, Gemini for pixels.

---

## The thesis

Raw image models are probabilistic painters. Point one at a photo with "make it warmer" and you get a different painting back — new composition, shifted perspective, decorations that weren't there before. Fine for exploration; useless for craft.

/img-ctrl-api is an argument that the right place to fix that is one level up. Claude reads the image, interrogates what the user actually wants, writes a structured JSON prompt with hardcoded preservation directives, calls Gemini, reads the result, scans for unrequested drift, and iterates. The same model that understands the brief also judges the output. No external reviewer, no roundtrip, no babysitter.

The skill ships a two-stage pipeline (1K iteration → 4K final) and a tile-based texture-aware upscaler for going beyond 4K. But the real payload is the orchestration contract in SKILL.md: every prompt must include the full JSON schema, the preservation preamble, and the negative prompt list. The frontier model enforces the contract on itself, because the frontier model is the only thing in the stack that can.

---

## What it does

- **Edit an image in natural language** — Claude reads the photo, asks for precision on what changes and what stays, builds the JSON prompt, calls Gemini
- **Iterate at 1K, render at 4K** — fast/cheap previews while you dial in the edit; upscaled 4K final (`--final`, ~$0.067) or native 4K via Gemini 3 Pro (`--final-hq`, ~$0.240)
- **Watermark-free** — API output has only the invisible SynthID metadata, not the visible sparkle overlay the web UI applies
- **Tile-based texture upscaling** — split to a grid, upscale each tile with material-specific texture prompts, crop-to-center + cosine-alpha-blend stitch. Go from 4K to 8K or 16K with no visible seams. 33% less BRISQUE distortion than generic upscaling in our benchmarks.
- **Multi-reference composition** — pass extra reference images (face, product, location) for consistency-heavy edits
- **Genre-aware** — when called by a video pipeline (`/vid-gen`, `/short-film-gen`, `/ideation-story`), genre cinematography presets are injected into every prompt

---

## Why route through Claude

The browser-automation sibling (`/img-ctrl`) drives the Gemini web UI. This one calls the API. Both sit behind the same orchestration contract, because the contract is what makes the output dependable:

1. **Natural language in, structured prompt out.** The user says "warm it up and add a coffee cup." Claude produces a ~2KB JSON prompt specifying lighting direction, color temperature, cup placement, preservation of every other object in frame, and a negative-prompt list. Gemini sees structured intent, not vibes.
2. **QC in the same context window.** After every render, Claude reads the result and compares it against the brief. Drift? Changed perspective? Extra vase on the shelf that wasn't requested? Caught before the user sees it.
3. **Self-correction loop.** If QC fails, Claude refines the JSON and re-runs — same session, same understanding of the user's intent. No state-serialization to an external reviewer.
4. **Deterministic preservation.** Every prompt hardcodes the "camera angle must not change, nothing added or removed beyond the edits array" preamble. The frontier model writes it, sends it, and enforces it.

---

## Install

```bash
curl -sL https://raw.githubusercontent.com/ioklmj1/img-ctrl-api/main/scripts/install.sh | bash
```

Then open Claude Code and type `/img-ctrl-api`.

Or manually:

```bash
mkdir -p ~/.claude/skills/img-ctrl-api
curl -sL https://raw.githubusercontent.com/ioklmj1/img-ctrl-api/main/SKILL.md         -o ~/.claude/skills/img-ctrl-api/SKILL.md
curl -sL https://raw.githubusercontent.com/ioklmj1/img-ctrl-api/main/gemini-api.js    -o ~/.claude/skills/img-ctrl-api/gemini-api.js
curl -sL https://raw.githubusercontent.com/ioklmj1/img-ctrl-api/main/texture-upscale.js -o ~/.claude/skills/img-ctrl-api/texture-upscale.js
curl -sL https://raw.githubusercontent.com/ioklmj1/img-ctrl-api/main/package.json     -o ~/.claude/skills/img-ctrl-api/package.json
cd ~/.claude/skills/img-ctrl-api && npm install
```

---

## Requirements

### Claude Code + Opus 4.7 (or newer)

This skill is built to be driven by Opus. Everything interesting happens in the orchestrator's head — the scripts are just hands.

### Gemini API key (free, BYOK)

Get one at [aistudio.google.com/apikey](https://aistudio.google.com/apikey). No credit card needed for the free tier.

```bash
export GEMINI_API_KEY="your_key_here"
```

### Node.js

For the two scripts and `sharp` (image I/O).

---

## Usage

Point Claude at an image and describe the edit:

```
/img-ctrl-api

Take the living room photo at ~/Desktop/sofa.png. I want the yellow sofa
re-upholstered in a deep forest green velvet. Keep everything else — the art,
the books, the lamp, the light — exactly as it is.
```

Claude will:
1. Read the image and ask clarifying questions if the edit is ambiguous
2. Write the full JSON prompt (edits + preserve + negative_prompt + technical + scene)
3. Run a 1K iteration preview
4. QC the result against the brief, show it to you
5. On approval, render the final 4K (`--final` by default; `--final-hq` if you ask for highest quality)
6. Optionally texture-upscale beyond 4K for print

---

## How the pipeline works

```
YOU say: "do X to this photo"
      │
      ▼
Claude reads the image + asks for precision
      │
      ▼
Claude writes structured JSON (edits, preserve, negative_prompt, technical, scene)
      │
      ▼
gemini-api.js → Gemini 3.1 Flash @ 1K  (iteration, ~$0.067)
      │
      ▼
Claude reads result → QC scan:
  - Perspective unchanged?
  - Only the requested edits applied?
  - Preserved items still pixel-identical?
      │
   pass │ fail → refine JSON, re-run
      ▼
YOU approve
      │
      ▼
--final           (Gemini 3.1 Flash @ 4K,  ~$0.067)
--final-hq        (Gemini 3 Pro    @ 4K,  ~$0.240, native)
      │
      ▼
(optional) texture-upscale.js  → 8K / 16K  via tile grid + cosine blend
```

---

## The paradigm

Routing image generation through a reasoning model is a different engineering problem than tuning the image model itself. The model is a painter. The skill is the studio: briefing, references, preservation contract, staged rendering, QC, revision. Claude runs the studio. Gemini paints.

The point isn't that Gemini needs a babysitter. The point is that a natural-language user doesn't speak JSON schema, and a painting model doesn't speak intent. The orchestrator sits in the middle and converts.

---

## Related

- **/img-ctrl** — sibling skill that drives the Gemini web UI via Chrome automation. Same orchestration contract, different backend. Use when you'd rather not pay for an API key.
- **/img-ctrl-eval** — companion image-quality benchmarking skill (BRISQUE, NIQE, NIMA, NRQM). Use it to validate texture-upscale output before print.
- **/ads-gen**, **/vid-gen**, **/short-film-gen**, **/ideation-story** — video pipelines that use this skill as their image sub-skill.

---

## License

CC BY-NC 4.0. See [LICENSE](LICENSE). Commercial licensing: leepyjonas@gmail.com.
