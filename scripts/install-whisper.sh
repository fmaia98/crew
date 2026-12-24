#!/bin/bash
set -euo pipefail

dest="${YARD_WHISPER_DIR:-$HOME/.local/share/crew/whisper}"
model="${WHISPER_MODEL:-small-q5_1}"
version="${WHISPER_VERSION:-v1.8.2}"

for tool in git make c++ ffmpeg curl; do
  command -v "$tool" >/dev/null || { echo "missing $tool" >&2; exit 1; }
done
if command -v cmake >/dev/null; then
  cmake=(cmake)
elif command -v uvx >/dev/null; then
  cmake=(uvx cmake)
else
  echo "missing cmake (or uvx to fetch it)" >&2
  exit 1
fi

mkdir -p "$dest/models"
src="$dest/src"
if [ -d "$src/.git" ]; then
  git -C "$src" fetch -q --depth 1 origin "refs/tags/$version:refs/tags/$version"
  git -C "$src" -c advice.detachedHead=false checkout -q "$version"
else
  git -c advice.detachedHead=false clone -q --depth 1 --branch "$version" https://github.com/ggml-org/whisper.cpp "$src"
fi

echo "==> building whisper-cli $version"
"${cmake[@]}" -S "$src" -B "$src/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
  -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON -DGGML_NATIVE=ON >/dev/null
nice "${cmake[@]}" --build "$src/build" -j "${CMAKE_BUILD_JOBS:-4}" --target whisper-cli >/dev/null
install -m 755 "$src/build/bin/whisper-cli" "$dest/whisper-cli.new" && mv "$dest/whisper-cli.new" "$dest/whisper-cli"

file="$dest/models/ggml-$model.bin"
if [ ! -s "$file" ]; then
  echo "==> downloading ggml-$model.bin"
  curl -fsSL -o "$file.part" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$model.bin"
  mv "$file.part" "$file"
fi

echo "==> checking"
"$dest/whisper-cli" -m "$file" -f "$src/samples/jfk.wav" -nt -np -l en -t "$(nproc)" 2>/dev/null | grep -qi "fellow americans" \
  || { echo "whisper-cli did not transcribe its sample" >&2; exit 1; }
echo "Speech to text is ready in $dest (model ggml-$model.bin). yardd uses it from the next message; no restart needed."
