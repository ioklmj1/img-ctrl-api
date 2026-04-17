#!/bin/bash
set -e

SKILL_DIR="$HOME/.claude/skills/img-ctrl-api"
REPO_URL="https://raw.githubusercontent.com/ioklmj1/img-ctrl-api/main"

echo ""
echo "  Installing /img-ctrl-api"
echo "  Watermark-free AI image editing via the Gemini API, orchestrated by Claude."
echo ""

mkdir -p "$SKILL_DIR"

echo "  Downloading skill file..."
curl -sL "$REPO_URL/SKILL.md" -o "$SKILL_DIR/SKILL.md"

echo "  Downloading scripts..."
curl -sL "$REPO_URL/gemini-api.js"     -o "$SKILL_DIR/gemini-api.js"
curl -sL "$REPO_URL/texture-upscale.js" -o "$SKILL_DIR/texture-upscale.js"
curl -sL "$REPO_URL/package.json"      -o "$SKILL_DIR/package.json"

echo ""
echo "  Installing node dependencies..."
( cd "$SKILL_DIR" && npm install --silent )

echo ""
echo "  Installed to $SKILL_DIR/"
echo ""

# Dependency checks
check_tool() {
    if command -v "$1" &> /dev/null; then
        echo "    $1: found"
    else
        echo "    $1: NOT FOUND (required)"
    fi
}

check_key() {
    if [ -n "${!1}" ]; then
        echo "    $1: set"
    else
        echo "    $1: NOT SET  (get one at https://aistudio.google.com/apikey)"
    fi
}

echo "  Checking dependencies..."
check_tool node
check_tool npm

echo ""
echo "  Checking API key..."
check_key GEMINI_API_KEY

echo ""
echo "  Open Claude Code and type: /img-ctrl-api"
echo ""
