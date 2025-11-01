# Progressive JPEG Visualization Tool

## What is this?

This web page renders progressive scans for JPEG files. This is useful in troubleshooting image encoding or checking what the worst-case user experience might look like under bad network conditions.

Just upload an image below and you will be able to switch between different scans if the JPEG is progressive.

For any issues / comments / suggestions, feel free to open an issue or pull request.

## Features

- **File-based Processing**: Upload a JPEG and view all scans in a carousel (original functionality)
- **Streaming API**: Process JPEG data incrementally as it arrives, perfect for network streaming scenarios
- **Standalone WASM**: New standalone WebAssembly implementation without Emscripten dependencies
- **Progressive Preview**: Display images as they load, showing increasing quality levels
- **Memory Efficient**: Optimized buffer management for both file and streaming operations
- **Auto-detection**: Automatically chooses the best available implementation (standalone or legacy)

## Technical Details

This page uses an adapted version of [jsk](https://gist.github.com/kdzwinel/a0bb9474b10fe1003e39cc3b87588531) that has been modified to run on [Web Assembly](https://webassembly.org/). It is compiled using [emscripten](https://emscripten.org/) and uses [Bootstrap](https://getbootstrap.com/) and its Carousel component in order to display different scans.

The tool now includes:
- **Streaming API**: Allows incremental processing of JPEG data as it downloads, enabling real-time preview of images during loading. See [STREAMING_API.md](STREAMING_API.md) for complete documentation.
- **Standalone WASM**: A new implementation that eliminates Emscripten runtime dependencies for better performance and smaller bundle size. See [STANDALONE_WASM.md](STANDALONE_WASM.md) for details.

## Quick Start

### File-based Processing (Original)
Open `index.html` and upload a progressive JPEG to see all scans in a carousel.

### Streaming Processing (New)
Open `streaming_example.html` to see incremental processing in action. The API processes JPEG data chunk-by-chunk, displaying previews as soon as complete scans are detected.

## Build Instructions

### Legacy Emscripten Build
1. To build the wasm file, run `bun run build-wasm` or `./build_jsk_web.sh`
2. To build the wasm with debug information, run `bun run build-wasm-debug` or `./build_jsk_web_debug.sh`

### Standalone WASM Build (Recommended)
1. To build standalone wasm, run `bun run build-wasm-standalone` or `./build_jsk_web_standalone.sh`
2. To build standalone wasm with debug information, run `bun run build-wasm-standalone-debug` or `./build_jsk_web_standalone_debug.sh`

### Build Both Versions
```bash
bun run build-all          # Build both production versions
bun run build-all-debug    # Build both debug versions
```

3. To serve the page locally, run `bun run serve`

The build scripts automatically export both the original `process_jpg()` function and the new streaming API functions. The standalone build eliminates Emscripten runtime dependencies for better performance.

## API Documentation

### File-based API (Original)
```javascript
// Write file to virtual filesystem
FS.writeFile('image.jpg', jpegDataArray);

// Process the JPEG
const result = ccall('process_jpg', 'number');

// Read individual scan files
const scanFiles = FS.readdir('.').filter(f => f.startsWith('scan_'));
```

### Streaming API (New)
```javascript
const processor = new JPEGStreamProcessor();

await processor.init(); // Note: now async

// Process chunks as they arrive
const result = processor.processChunk(dataChunk);
if (result) {
    // New scan available!
    console.log(`Scan ${result.scanLevel} ready`);
    imgElement.src = result.dataURL;
}

processor.cleanup();
```

### Standalone WASM API (Direct Usage)
```javascript
const processor = new StandaloneJPEGProcessor();

await processor.load('jsk_web_standalone.wasm'); // Load WASM module
await processor.init(); // Initialize processor

const result = processor.processChunk(dataChunk);
if (result) {
    console.log(`Direct standalone scan ${result.scanLevel}`);
}

processor.cleanup();
```

For complete API documentation:
- See [STREAMING_API.md](STREAMING_API.md) for the unified streaming API
- See [STANDALONE_WASM.md](STANDALONE_WASM.md) for standalone WASM details

## Examples

- `index.html` - Original file-based visualization with carousel
- `streaming_example.html` - Streaming API demonstration
- `standalone_example.html` - Direct standalone WASM usage example
- `test_standalone_comparison.html` - Compare standalone vs legacy implementations
- `test_streaming.html` - Automated test suite for streaming functionality

## Testing

### Command Line Tests
```bash
# Test streaming API with test.jpg
node test_streaming_node.js

# Test backward compatibility
node test_backward_compat_node.js
```

### Browser Tests
Run test suite by opening these files in a browser:
- `test_streaming.html` - Automated streaming API tests
- `test_backward_compatibility.html` - Backward compatibility verification
- `test_standalone_comparison.html` - Standalone vs legacy comparison
- `streaming_example.html` - Interactive streaming demo
- `standalone_example.html` - Direct standalone WASM demo

The tests verify:
- API initialization and cleanup
- Chunk processing and scan detection
- Error handling
- Multiple session support
- JavaScript wrapper functionality
- Backward compatibility with original API
- Standalone vs legacy implementation parity
- Memory management and performance
