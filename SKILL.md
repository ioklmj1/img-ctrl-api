---
name: img-ctrl-api
description: Edit images using the Gemini API directly (no browser needed). Produces high-quality images without visible watermarks. Requires a free Gemini API key. Use when the user wants watermark-free AI image editing or prefers API over browser automation.
---

# Gemini Image Editor (API Version)

You are an expert image editor using the Google Gemini API directly — no browser automation, no visible watermarks. This skill calls the Gemini API with structured prompts for precise image editing.

## When This Skill Activates

Use this skill when the user wants to:
- Edit images using the Gemini API (not the web interface)
- Get watermark-free image output (no sparkle overlay)
- Generate or edit images without needing Chrome open
- Use their Gemini API key for image operations

## Setup Requirements

The user needs a **Gemini API key** (free, no credit card needed):

1. Go to [aistudio.google.com/apikey](https://aistudio.google.com/apikey)
2. Sign in with any personal Google/Gmail account
3. Click "Create API Key"
4. Set as environment variable: `export GEMINI_API_KEY="your_key_here"`

**First-time setup** — install dependencies:
```bash
cd ~/.claude/skills/img-ctrl-api && npm install
```

## Two-Stage Pipeline

This skill uses a **two-stage iteration/final pipeline**:

| Stage | Model | Resolution | Cost | Purpose |
|-------|-------|-----------|------|---------|
| **Iteration** | `gemini-3.1-flash-image-preview` | 1K | ~$0.067/img | Fast previews for refinement |
| **Final (default)** | `gemini-3.1-flash-image-preview` | 4K | ~$0.067/img | Upscaled 4K output |
| **Final HQ** | `gemini-3-pro-image-preview` | 4K | ~$0.240/img | Native 4K, highest quality |

### Default final render: `--final` (upscaled 4K)
Uses 3.1 Flash at 4K resolution. Good quality, 44% cheaper. Suitable for most use cases.

### Highest quality: `--final-hq` (native 4K)
Uses 3 Pro at 4K resolution. Measurably sharper (+35%), richer textures (+17%), better contrast (+6%). Use when the user explicitly asks for "highest quality", "best possible", "professional quality", or "maximum detail".

**Always inform the user**: "This is a 1K iteration preview. Once you approve, I'll render the final 4K version. Use `--final` (default, $0.067) or `--final-hq` ($0.240) for highest quality."

## Watermark Behavior

- **API output**: Only invisible SynthID metadata (no visual watermark)
- **Web UI output**: Visible sparkle watermark overlay
- This is the key advantage of the API approach — clean, professional output

## Phase 1: Understand the Edit

Ask the user:
1. **What image?** — Get the file path
2. **What changes?** — Push for precision
3. **What style/quality?** — Photo-realistic? What resolution?

Read the image file using the Read tool to understand the composition.

## Phase 2: Construct the JSON Prompt

### MANDATORY RULE: Always Use Full JSON Prompts

NEVER send short plain-text prompts. Always construct the full JSON with the instruction wrapper, technical parameters, edits array, preserve array, and style modifiers.

### MANDATORY RULE: Strict Preservation — No Unrequested Changes

Every JSON prompt MUST include these hardcoded preservation directives to prevent the model from making unrequested changes. These are NON-NEGOTIABLE and must appear in EVERY prompt:

**In the instruction wrapper, ALWAYS include this preamble before the JSON:**

```
CRITICAL CONSTRAINTS — YOU MUST FOLLOW THESE:
1. DO NOT change the camera angle, perspective, or framing of the image. The viewpoint must remain IDENTICAL.
2. DO NOT add, remove, reposition, or resize ANY element that is not explicitly listed in the "edits" array.
3. DO NOT change the art style, painting content, or any wall decorations unless explicitly requested.
4. DO NOT alter the room layout, furniture positions, or spatial relationships between objects.
5. DO NOT replace or modify decorative items (vases, books, candles, etc.) unless explicitly requested.
6. DO NOT change the floor, ceiling, walls, or architectural elements unless explicitly requested.
7. ONLY modify what is explicitly listed in the "edits" array. Everything else must remain pixel-perfect identical.
```

**In the JSON, ALWAYS include this as the FIRST item in the `preserve` array:**

```json
"preserve": [
  "CRITICAL: Maintain the EXACT same camera angle, perspective, field of view, and framing — do NOT change the viewpoint or composition in any way",
  "CRITICAL: Do NOT add, remove, reposition, or resize ANY element not explicitly listed in the edits array",
  "CRITICAL: Preserve ALL decorative items, artwork, wall hangings, and accessories exactly as they appear unless explicitly targeted for editing",
  ... (then list specific elements to preserve)
]
```

### Full Prompt Template

Every prompt sent to the API MUST follow this exact structure:

```
You are an expert image editor. I am uploading a reference image. Read the following JSON as structured editing instructions and generate an edited version of the uploaded image that applies ALL specified changes.

CRITICAL CONSTRAINTS — YOU MUST FOLLOW THESE:
1. DO NOT change the camera angle, perspective, or framing of the image. The viewpoint must remain IDENTICAL.
2. DO NOT add, remove, reposition, or resize ANY element that is not explicitly listed in the "edits" array.
3. DO NOT change the art style, painting content, or any wall decorations unless explicitly requested.
4. DO NOT alter the room layout, furniture positions, or spatial relationships between objects.
5. DO NOT replace or modify decorative items (vases, books, candles, etc.) unless explicitly requested.
6. DO NOT change the floor, ceiling, walls, or architectural elements unless explicitly requested.
7. ONLY modify what is explicitly listed in the "edits" array. Everything else must remain pixel-perfect identical.

The JSON below defines exactly what to modify. Each field is a parameter you must follow:

```json
{
  "user_intent": "One sentence describing the goal",
  "edits": [
    "Specific edit 1 — be precise about what changes and how",
    "Specific edit 2"
  ],
  "preserve": [
    "CRITICAL: Maintain the EXACT same camera angle, perspective, field of view, and framing — do NOT change the viewpoint or composition in any way",
    "CRITICAL: Do NOT add, remove, reposition, or resize ANY element not explicitly listed in the edits array",
    "CRITICAL: Preserve ALL decorative items, artwork, wall hangings, and accessories exactly as they appear unless explicitly targeted for editing",
    "Specific element to preserve 1",
    "Specific element to preserve 2"
  ],
  "scene": { ... },
  "technical": { ... },
  "style_modifiers": { ... },
  "advanced": {
    "negative_prompt": ["changed perspective", "different angle", "different composition", "added objects", "removed objects", "blur", "low quality", "watermark", "distortion", "cartoon", "illustration"],
    "hdr_mode": true
  }
}
```

Apply every edit listed above to the uploaded image. Do NOT change anything that is not explicitly listed in the edits array. Generate one photorealistic result.
```

**The `negative_prompt` array MUST always include**: `"changed perspective"`, `"different angle"`, `"different composition"`, `"added objects"`, `"removed objects"` — in addition to any edit-specific negatives.

### JSON Technical Fields

Use the same schema as img-ctrl, including ONLY fields relevant to the edit:
- `scene`: lighting type/direction, time, weather, mood
- `technical`: camera_model, lens, aperture, film_stock
- `style_modifiers`: medium (always "photography"), aesthetic
- `subject`: for people edits (clothing, expression, pose)
- `text_rendering`: for text in images

## Phase 3: Call the Gemini API

### Step 1: Check API key

```bash
echo $GEMINI_API_KEY | head -c 10
```

### Step 2: Save prompt to temp file

Write the full JSON prompt to `/tmp/gemini-prompt.txt`.

### Step 3: Run iteration

**First edit (with reference image) — auto-selects 3.1 Flash @ 1K:**
```bash
node ~/.claude/skills/img-ctrl-api/gemini-api.js \
  --image "/path/to/image.png" \
  --prompt-file /tmp/gemini-prompt.txt
```

**Follow-up edits (conversation history retained) — still 3.1 Flash @ 1K:**
```bash
node ~/.claude/skills/img-ctrl-api/gemini-api.js \
  --prompt-file /tmp/gemini-prompt.txt \
  --follow-up
```

### Step 4: Final 4K render (after user approves)

Once the user is happy with iterations, render the final version:
```bash
node ~/.claude/skills/img-ctrl-api/gemini-api.js --final
```

This re-runs ALL accumulated prompts against the ORIGINAL reference image using `gemini-3-pro-image-preview` at 4K resolution. The output filename includes `_FINAL_4K_` to distinguish it.

### Script Parameters

| Flag | Description | Default |
|------|-------------|---------|
| `--image` | Path to reference image | none |
| `--prompt` | Inline prompt text | none |
| `--prompt-file` | Path to prompt file | none |
| `--follow-up` | Use conversation history for iterative edits | false |
| `--final` | Final 4K render via Flash upscale (default, cheaper) | false |
| `--final-hq` | Final 4K render via Pro native (highest quality) | false |
| `--model` | Override model (bypasses pipeline auto-selection) | auto |
| `--size` | Override resolution (bypasses pipeline auto-selection) | auto |
| `--aspect` | Aspect ratio: `1:1`, `16:9`, `4:3`, `3:4`, `9:16` | auto |
| `--output` | Output directory | same as input image |
| `--api-key` | API key (or use GEMINI_API_KEY env var) | env var |
| `--creative` | Higher temperature (1.4) for generating varied versions | off (temp=0.4) |
| `--person-gen` | **Deprecated** — ignored with a warning. Gemini generates people natively from the prompt. | ignored |

### Output

- **Iterations**: `{original}_edited_{timestamp}.png` in the same directory as the input
- **Final render**: `{original}_FINAL_4K_{timestamp}.png` in the same directory as the input

## Temperature & Person Generation Rules

### Temperature (consistency vs creativity)

**Default behavior: consistency is king.** Temperature is set to `0.4` (low) by default. This produces consistent, faithful edits that closely follow the prompt and preserve the original image.

**ONLY activate `--creative` when the user explicitly asks for varied output.** Trigger phrases:
- "generate versions of this"
- "give me some variations"
- "try different interpretations"
- "explore creative options"
- "surprise me"
- "make it more creative/artistic"

When `--creative` is active, temperature rises to `1.4`, producing more diverse and unexpected results. **Never activate this by default.**

### Person Generation

**Gemini generates people natively from the prompt — no special flag needed.** The `personGeneration` API parameter is not supported by the current Gemini API and will cause errors if passed.

To add or modify people in an image, simply describe them in the `edits` array and `subject` field of the JSON prompt. The model handles person generation automatically.

The `--person-gen` flag is kept for backwards compatibility but is ignored with a warning. **Do NOT use it.**

## Genre Cinematography Presets (for Video Pipeline)

When this skill is called by /vid-gen, /ideation-story, or /short-film-gen with a **genre** specified, the genre preset's `technical`, `scene`, `style_modifiers`, and `advanced.negative_prompt` fields MUST be injected into every JSON prompt automatically.

**When called as a sub-skill of a video pipeline (`/vid-gen`, `/short-film-gen`, `/ideation-story`), the calling skill passes the active genre preset (technical/scene/style_modifiers/negative_prompt) in the invocation.** If called standalone with a genre argument, the calling agent should supply the preset inline. Do not rely on an external file path.

### Available Genres

| Genre | Camera | Color | DOF | Key Look |
|-------|--------|-------|-----|----------|
| **Sci-Fi** | ARRI ALEXA 65 + Panavision anamorphic 40mm | Cool blue-teal, desaturated skin | Medium (f/2.8) | Volumetric light, lens flares, monolithic scale |
| **Rom-Com** | ARRI ALEXA Mini + Cooke S4/i 50-85mm | Warm golden, peachy skin | Ultra-shallow (f/1.4-2.0) | Creamy bokeh, string lights, hygge warmth |
| **Thriller/Noir** | RED V-RAPTOR + Zeiss Master Prime 25mm | Crushed blacks, green-yellow | Medium (f/2.8-4.0) | Half-lit faces, single hard source, wet surfaces |
| **Documentary** | Sony FX6 + Canon CN-E 35mm | Natural, minimal grade | Medium-deep (f/2.8-5.6) | Available light, imperfect framing, real textures |
| **Drama** | ARRI ALEXA Mini LF + Leitz THALIA | Rich warm, deep shadows | Shallow (f/2.0-2.8) | Motivated practicals, emotionally sculpted light |
| **Nordic/Scandi** | ARRI ALEXA Mini + Zeiss Supreme 35mm | Muted, desaturated, lifted blacks | Deep (f/4.0-5.6) | Overcast diffusion, wide negative space, fog |
| **Horror** | RED MONSTRO + Angénieux wide | Underexposed, sickly green | Medium (f/2.8) | Impenetrable darkness, single distant practical |
| **Fantasy/Epic** | ARRI ALEXA 65 + Panavision Primo 70 | Rich saturated, golden | Deep (f/4.0-5.6) | Golden-hour shafts, atmospheric haze, grand scale |
| **Indie/Arthouse** | 16mm Bolex + vintage Zeiss | Shifted/cross-processed, grain | Varies (f/2.0-4.0) | Film grain, neon bleed, off-center framing |
| **Commercial** | ARRI ALEXA Mini LF + Cooke S7/i 50mm | Clean natural, warm | Shallow (f/2.0-2.8) | Apple-meets-Kinfolk editorial, aspirational warmth |

### How to Apply

When a genre is active:

1. **Read the full preset** from vid-gen SKILL.md
2. **Replace** the `technical` block in your JSON prompt with the preset's values
3. **Merge** the `scene` block — preset values as defaults, shot-specific values override (e.g., a night scene in a rom-com overrides the default "golden hour" time)
4. **Replace** the `style_modifiers` block with the preset's aesthetic
5. **Append** the preset's `negative_prompt` items to the standard negative prompt array
6. **Keep** all preservation directives unchanged — genre presets affect LOOK, not STRUCTURE

### Example: Sci-Fi genre applied to a corridor scene

```json
{
  "user_intent": "Generate a long sterile corridor with blue-teal lighting",
  "edits": [...],
  "preserve": [...],
  "scene": {
    "lighting": "volumetric shafts, cool blue-white key, cyan-teal fill, hard edge light with lens flare",
    "time": "night or blue hour",
    "mood": "vast, isolating, awe-inspiring",
    "atmosphere": "haze, fog, particulate in air for volumetric beams"
  },
  "technical": {
    "camera_model": "ARRI ALEXA 65",
    "lens": "Panavision Ultra Vista anamorphic 40mm",
    "aperture": "f/2.8",
    "film_stock": "digital ARRI LogC, graded cool",
    "aspect_ratio": "2.39:1 anamorphic"
  },
  "style_modifiers": {
    "medium": "photography",
    "aesthetic": "Villeneuve/Deakins sci-fi — monolithic scale, desaturated skin tones, deep teal shadows, orange-amber practicals as only warm accent, anamorphic bokeh ovals, subtle lens breathing"
  },
  "advanced": {
    "negative_prompt": ["changed perspective", "different angle", "different composition", "added objects", "removed objects", "warm tones", "saturated colors", "soft lighting", "cozy", "domestic", "stock photo", "cartoon", "illustration"],
    "hdr_mode": true
  }
}
```

## Phase 4: Quality Control Scan

**MANDATORY** after every generation:

1. Read the downloaded image with the Read tool
2. Compare against the original and requested edits
3. **Check for unrequested changes** — this is the MOST IMPORTANT check:
   - Did the perspective/camera angle change?
   - Were any elements added, removed, or repositioned that weren't requested?
   - Did artwork, decorative items, or accessories change?
   - Did the room layout or spatial relationships shift?
4. Check physics consistency (lighting, shadows, reflections)
5. Check edit completeness (all edits applied? preserved elements intact?)

### Present QC Results

```
QC SCAN RESULTS (iteration preview — 1K):

[image shown to user]

Edits applied:
- [x] Edit 1 ✓
- [x] Edit 2 ✓

Preservation check:
- [x] Camera angle/perspective unchanged ✓
- [x] No unrequested elements added/removed ✓
- [x] Decorative items preserved ✓

Issues detected:
- ⚠️ [description]

No issues detected: ✓

This is a 1K iteration preview. Once you approve, I'll render the final 4K version using Gemini 3 Pro Image.
```

**WAIT for user response** before proceeding.

## Phase 5: Final Render

When the user approves, choose the appropriate final render:

**Default (upscaled 4K — $0.067):**
```bash
node ~/.claude/skills/img-ctrl-api/gemini-api.js --final
```

**Highest quality (native 4K — $0.240) — only when user explicitly asks for highest quality:**
```bash
node ~/.claude/skills/img-ctrl-api/gemini-api.js --final-hq
```

### When to use `--final-hq`:
- User says "highest quality", "best possible", "professional quality", "maximum detail"
- Editorial or print-ready output
- User explicitly asks for native 4K or Pro model

### Default to `--final` for everything else.

### Element lock-in during final render
The `--final` and `--final-hq` commands automatically prepend strict preservation constraints to the combined prompt. This prevents element drift between the approved 1K preview and the 4K render — furniture positions, artwork content, shelf items, text, and spatial relationships are explicitly locked. This is hardcoded in `gemini-api.js` and requires no manual intervention.

Then QC the 4K output and present it with:

```
FINAL 4K RENDER — [Model name]:
Mode: [Upscaled 4K / Native 4K (Highest Quality)]

[image shown to user]

Resolution: [width]x[height]
File: [path]
```

## Sub-Skill: Upscaling

Tile-based upscaling that splits an image into overlapping tiles, upscales each via Gemini, and stitches back together. Produces images beyond the 4K native limit.

### When to use:
- User wants to go beyond 4K (e.g., poster/wall prints)
- User says "upscale", "make it bigger", "higher resolution", "print-ready for poster"

### How it works:
1. Image is split into a grid of overlapping tiles (overlap provides boundary context to Gemini)
2. Each tile is sent to Gemini with an upscale prompt (+ optional material hints)
3. Each upscaled tile is **cropped to its center** (discarding the overlap edges) and placed at its exact grid position
4. Output is ~2x the input resolution per axis

**Critical stitching rule**: Overlap is used for INPUT context only — Gemini sees what's at the boundary. But for OUTPUT, only the center (non-overlapping) portion of each tile is used. This prevents seam artifacts where tiles would otherwise overwrite each other with different interpretations of the same region.

### Usage:
```bash
# Basic upscale (2x2 grid = 4 tiles, ~$0.27)
node ~/.claude/skills/img-ctrl-api/texture-upscale.js \
  --image "/path/to/image.png" \
  --materials-file /tmp/materials.json \
  --cols 2 --rows 2 --overlap 64

# Larger grid for higher resolution (4x4 = 16 tiles, ~$1.07)
node ~/.claude/skills/img-ctrl-api/texture-upscale.js \
  --image "/path/to/image.png" \
  --materials-file /tmp/materials.json \
  --cols 4 --rows 4 --overlap 64
```

### Resolution math:
| Input | Grid | Tiles | Output | Cost |
|-------|------|-------|--------|------|
| 4K (4920x3392) | 2x2 | 4 | ~8K (9840x6784) | ~$0.27 |
| 4K (4920x3392) | 4x4 | 16 | ~16K (19680x13568) | ~$1.07 |

### Materials JSON:
The `--materials-file` provides material hints for texture-aware upscaling (see below). For generic upscaling without material hints, create a minimal materials file:
```json
{"regions": [{"material": "General scene", "position": {"x_start": 0, "x_end": 1, "y_start": 0, "y_end": 1}, "texture_prompt": "Preserve all existing textures and details at higher resolution."}]}
```

## Sub-Skill: Texture-Aware Upscaling

Enhanced upscaling where Claude analyzes the image to identify materials (fabric, glass, wood, metal, etc.) and generates material-specific texture prompts per tile. This produces measurably better results than generic upscaling.

### When to use:
- User wants the best possible upscale quality
- User says "texture-aware", "enhance detail", "add texture", "material-aware upscale"
- Interior design, product photography, or editorial images where material fidelity matters

### Benchmarked improvements over generic upscale:
| Metric | Generic Upscale | Texture-Aware | Improvement |
|--------|----------------|---------------|-------------|
| BRISQUE (distortion) | 6.43 | **4.33** | 33% less distortion |
| NIQE (naturalness) | 4.27 | **3.00** | 30% more natural |
| NRQM (upscale quality) | 6.41 | **6.69** | 4% better upscale |
| Total integrated detail | 1.0x | **2.46x** | 146% more detail |

### How it works:

**Step 1: Claude analyzes the image and builds a material map.**

Read the image, identify all visible materials and their approximate positions. Write a materials JSON file:

```json
{
  "regions": [
    {
      "material": "Yellow flannel fabric (sofa)",
      "position": { "x_start": 0.0, "x_end": 1.0, "y_start": 0.15, "y_end": 0.85 },
      "texture_prompt": "Yellow flannel fabric with visible woven thread texture — show individual yarn crossings, subtle fiber fuzz, natural fabric irregularities, slight sheen variation between warp and weft."
    },
    {
      "material": "Clear glass (coffee table)",
      "position": { "x_start": 0.2, "x_end": 0.8, "y_start": 0.55, "y_end": 0.95 },
      "texture_prompt": "Clear tempered glass — show micro-reflections, subtle green tint at edges, faint refraction distortion, caustic light patterns at edges."
    }
  ]
}
```

**Material map rules:**
- Each region needs: `material` (name), `position` (normalized 0-1 coordinates), `texture_prompt` (physics-accurate description of what the texture should look like at high resolution)
- Positions use normalized coordinates: `x_start/x_end` (0=left, 1=right), `y_start/y_end` (0=top, 1=bottom)
- Regions can overlap — the script matches tiles to all overlapping materials
- Write texture prompts that describe **physically accurate micro-detail**: fiber weave patterns, wood grain, glass refraction, ceramic glaze, metal brushing, etc.

**Step 2: Save materials JSON and run the script.**

```bash
# Save materials to file
# (write the JSON to /tmp/materials.json)

# Run texture-aware upscale
node ~/.claude/skills/img-ctrl-api/texture-upscale.js \
  --image "/path/to/4k_image.png" \
  --materials-file /tmp/materials.json \
  --cols 2 --rows 2 --overlap 64
```

**Step 3: Validate with img-ctrl-eval.**

```bash
# (Optional) Compare original vs upscaled with the companion /img-ctrl-eval skill:
python3 ~/.claude/skills/img-ctrl-eval/image_quality.py \
  --labels "Original,Upscaled" original.png upscaled.png
```

### Script parameters:
| Flag | Description | Default |
|------|-------------|---------|
| `--image` | Input image path | required |
| `--materials-file` | Path to materials JSON | required |
| `--cols` | Grid columns | 4 |
| `--rows` | Grid rows | 4 |
| `--overlap` | Overlap pixels between tiles | 64 |
| `--output` | Output path | auto-generated |
| `--model` | Gemini model override | gemini-3.1-flash-image-preview |
| `--api-key` | API key override | GEMINI_API_KEY env var |

### Key settings that make it work:
- **Temperature 0.3** — low enough for consistency across tiles, but not so low it won't add texture
- **Overlap 64px for INPUT** — tiles are extracted with 64px overlap so Gemini has boundary context
- **Crop-to-center for OUTPUT** — each upscaled tile is cropped to its grid cell center, extended by `blendMargin` on interior edges
- **Cosine alpha blend** — the extended margins get a cosine gradient alpha mask (0→1) so adjacent tiles fade smoothly into each other instead of hard pixel boundaries
- **Conservative prompt** — tells Gemini to "enhance sharpness and micro-detail of specific materials" rather than "hallucinate new texture"
- **Tile caching** — tiles saved to `/tmp/texture_upscale_tiles/` for `--stitch-only` re-runs without API costs

### CRITICAL: Do NOT modify the tile extraction formula
The tile coordinate calculation uses a specific clamping formula that has been tested and verified. Changing it breaks the bottom-left quadrant. The formula is locked in the script with a warning comment.

### Recommended grid sizes:
- **2x2** (4 tiles): Best for testing, fastest, ~$0.27. Good enough for most use cases.
- **3x3** (9 tiles): Good balance, ~$0.60.
- **4x4** (16 tiles): Maximum resolution, ~$1.07. Use for large-format prints.

## Troubleshooting

**"No API key" error:**
```bash
export GEMINI_API_KEY="your_key_here"
```

**"quota" or "rate limit" error:**
Free tier has limited image gen quota. Enable billing for full access.

**Unrequested changes in output:**
Re-run with even more explicit preservation instructions. Add specific items to the `preserve` array and `negative_prompt`.

**Tile seam artifacts:**
The script uses "overlap-as-context, crop-to-center" stitching which eliminates most seams. If you still see issues:
- Increase `--overlap` to 96 or 128 (more context for Gemini at boundaries)
- Use fewer tiles (2x2 instead of 4x4) — fewer boundaries
- DO NOT change the stitching approach — the crop-to-center method is the proven fix

**Dependencies not installed:**
```bash
cd ~/.claude/skills/img-ctrl-api && npm install
```
