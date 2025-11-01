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

# Build standalone WASM with minimal runtime
emcc jsk_web.c \
    -o jsk_web_standalone.js \
    -s WASM=1 \
    -s EXPORTED_FUNCTIONS='["_init_jpeg_stream","_process_jpeg_stream","_get_jpeg_data","_get_jpeg_data_size","_cleanup_jpeg_stream","_malloc","_free"]' \
    -s EXPORTED_RUNTIME_METHODS='["cwrap","HEAPU8"]' \
    -s ALLOW_MEMORY_GROWTH=1 \
    -s INITIAL_MEMORY=64MB \
    -s MAXIMUM_MEMORY=128MB \
    -s WASM_ASYNC_COMPILATION=0 \
    -s MODULARIZE=1 \
    -s EXPORT_NAME="'StandaloneJpegProcessor'" \
    -s SINGLE_FILE=1 \
    -O2

echo "✓ Standalone WASM module built successfully: jsk_web_standalone.wasm"

# Show file size for comparison
if [ -f "jsk_web_standalone.wasm" ]; then
    SIZE=$(stat -f%z "jsk_web_standalone.wasm" 2>/dev/null || stat -c%s "jsk_web_standalone.wasm" 2>/dev/null || echo "unknown")
    echo "  File size: $SIZE bytes"
fi

echo "Build complete!"