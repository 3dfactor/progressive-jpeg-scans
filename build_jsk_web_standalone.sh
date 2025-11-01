#!/bin/bash

# Build script for standalone WebAssembly module
# This script creates a WASM module without Emscripten JavaScript runtime dependencies

set -e

echo "Building standalone WebAssembly module..."

# Check if emcc is available
if ! command -v emcc &> /dev/null; then
    echo "Error: emcc (Emscripten compiler) not found in PATH"
    echo "Please install Emscripten and activate it in your current shell"
    exit 1
fi

# Build standalone WASM with optimized flags
emcc jsk_web.c \
    -s WASM=1 \
    -s SIDE_MODULE=1 \
    -s EXPORTED_FUNCTIONS='["_init_jpeg_stream","_process_jpeg_stream","_get_jpeg_data","_get_jpeg_data_size","_cleanup_jpeg_stream","_malloc","_free"]' \
    -s EXPORTED_RUNTIME_METHODS=[] \
    -s ALLOW_MEMORY_GROWTH=1 \
    -s INITIAL_MEMORY=16MB \
    -s MAX_MEMORY=128MB \
    -s MALLOC=emmalloc \
    -s ABORTING_MALLOC=0 \
    -O2 \
    -o jsk_web_standalone.wasm

echo "✓ Standalone WASM module built successfully: jsk_web_standalone.wasm"

# Show file size for comparison
if [ -f "jsk_web_standalone.wasm" ]; then
    SIZE=$(stat -f%z "jsk_web_standalone.wasm" 2>/dev/null || stat -c%s "jsk_web_standalone.wasm" 2>/dev/null || echo "unknown")
    echo "  File size: $SIZE bytes"
fi

echo "Build complete!"