# Progressive JPEG Visualization Tool

## What is this?

This web page renders progressive scans for JPEG files. This is useful in troubleshooting image encoding or checking what the worst-case user experience might look like under bad network conditions.

Just upload an image below and you will be able to switch between different scans if the JPEG is progressive.

For any issues / comments / suggestions, feel free to open an issue or pull request.

## Features

- **File-based Processing**: Upload a JPEG and view all scans in a carousel (original functionality)
- **Streaming API**: Process JPEG data incrementally as it arrives, perfect for network streaming scenarios
- **Progressive Preview**: Display images as they load, showing increasing quality levels
- **Memory Efficient**: Optimized buffer management for both file and streaming operations

## Technical Details

This page uses an adapted version of [jsk](https://gist.github.com/kdzwinel/a0bb9474b10fe1003e39cc3b87588531) that has been modified to run on [Web Assembly](https://webassembly.org/). It is compiled using [emscripten](https://emscripten.org/) and uses [Bootstrap](https://getbootstrap.com/) and its Carousel component in order to display the different scans.

The tool now includes a **Streaming API** that allows incremental processing of JPEG data as it downloads, enabling real-time preview of images during loading. See [STREAMING_API.md](STREAMING_API.md) for complete documentation.

## Quick Start

### File-based Processing (Original)
Open `index.html` and upload a progressive JPEG to see all scans in a carousel.

### Streaming Processing (New)
Open `streaming_example.html` to see incremental processing in action. The API processes JPEG data chunk-by-chunk, displaying previews as soon as complete scans are detected.

## Build Instructions

1. To build the wasm file, run `bun run build-wasm` or `./build_jsk_web.sh`
2. To build the wasm with debug information, run `bun run build-wasm-debug` or `./build_jsk_web_debug.sh`
3. To serve the page locally, run `bun run serve`

The build scripts automatically export both the original `process_jpg()` function and the new streaming API functions, along with required runtime methods (`malloc`, `free`, `HEAPU8`).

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

processor.init();

// Process chunks as they arrive
const result = processor.processChunk(dataChunk);
if (result) {
    // New scan available!
    console.log(`Scan ${result.scanLevel} ready`);
    imgElement.src = result.dataURL;
}

processor.cleanup();
```

For complete API documentation, see [STREAMING_API.md](STREAMING_API.md).

## Examples

- `index.html` - Original file-based visualization with carousel
- `streaming_example.html` - Streaming API demonstration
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
Run the test suite by opening these files in a browser:
- `test_streaming.html` - Automated streaming API tests
- `test_backward_compatibility.html` - Backward compatibility verification
- `streaming_example.html` - Interactive streaming demo

The tests verify:
- API initialization and cleanup
- Chunk processing and scan detection
- Error handling
- Multiple session support
- JavaScript wrapper functionality
- Backward compatibility with original API
