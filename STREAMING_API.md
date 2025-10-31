# JPEG Streaming API Documentation

## Overview

The JPEG Streaming API provides incremental processing of progressive JPEG files, allowing real-time preview of images as they download. This is particularly useful for web applications that need to display images before they fully load.

## Features

- **Incremental Processing**: Process JPEG data chunk-by-chunk as it arrives
- **Scan Detection**: Automatically detect complete scan boundaries in partial data
- **Valid JPEG Output**: Generate properly terminated JPEGs with EOI markers for each scan
- **Memory Efficient**: Optimized buffer management for streaming scenarios
- **Error Handling**: Robust error codes and recovery mechanisms

## C API

### Functions

#### `int init_jpeg_stream(void)`

Initialize a new JPEG streaming session.

**Returns:**
- `0` (JPEG_SUCCESS) on success
- Negative error code on failure

**Example:**
```c
if (init_jpeg_stream() != JPEG_SUCCESS) {
    fprintf(stderr, "Failed to initialize stream\n");
    return -1;
}
```

#### `int process_jpeg_stream(uint8_t* data, size_t data_size)`

Process a chunk of JPEG data incrementally.

**Parameters:**
- `data`: Pointer to incoming data chunk
- `data_size`: Size of the data chunk in bytes

**Returns:**
- `0` if no complete scan detected yet
- Positive integer (1, 2, 3, ...) for scan level if a new complete scan is available
- Negative error code on failure

**Example:**
```c
int scan_level = process_jpeg_stream(chunk, chunk_size);
if (scan_level > 0) {
    printf("New scan available: %d\n", scan_level);
    uint8_t* jpeg_data = get_jpeg_data();
    size_t jpeg_size = get_jpeg_data_size();
    // Use jpeg_data...
}
```

#### `uint8_t* get_jpeg_data(void)`

Get pointer to the generated JPEG data for the highest complete scan.

**Returns:**
- Pointer to JPEG data buffer
- Valid until next `process_jpeg_stream()` call or `cleanup_jpeg_stream()`

#### `size_t get_jpeg_data_size(void)`

Get size of the generated JPEG data.

**Returns:**
- Size of JPEG data in bytes

#### `void cleanup_jpeg_stream(void)`

Clean up streaming session and free all allocated resources.

**Example:**
```c
cleanup_jpeg_stream();
```

### Error Codes

```c
#define JPEG_SUCCESS                0   // Success
#define JPEG_ERROR_INVALID_DATA    -1   // Invalid JPEG data
#define JPEG_ERROR_PREMATURE_EOF   -2   // Premature end of file
#define JPEG_ERROR_INVALID_MARKER  -3   // Invalid JPEG marker
#define JPEG_ERROR_MEMORY_ALLOCATION -4 // Memory allocation failed
#define JPEG_ERROR_NOT_INITIALIZED -5   // Stream not initialized
#define JPEG_ERROR_BUFFER_TOO_SMALL -6  // Buffer size limit exceeded
```

## JavaScript API

### JPEGStreamProcessor Class

High-level JavaScript wrapper for the WASM streaming API.

#### Constructor

```javascript
const processor = new JPEGStreamProcessor();
```

#### Methods

##### `init()`

Initialize the streaming processor.

**Returns:** `boolean` - true if successful

```javascript
if (!processor.init()) {
    console.error('Failed to initialize');
}
```

##### `processChunk(data)`

Process a chunk of JPEG data.

**Parameters:**
- `data`: `Uint8Array` or `ArrayBuffer` containing JPEG data

**Returns:** `Object | null`
- `null` if no new scan available
- `{ scanLevel, jpegData, dataURL }` if new scan is available

```javascript
const result = processor.processChunk(chunk);
if (result) {
    console.log(`Scan ${result.scanLevel} available`);
    imgElement.src = result.dataURL;
}
```

##### `cleanup()`

Clean up resources.

```javascript
processor.cleanup();
```

##### `getCurrentScanLevel()`

Get the current scan level.

**Returns:** `number` - Current scan level

### Helper Functions

#### `fetchAndStreamJPEG(url, onScan, onComplete, onError)`

Fetch and process a JPEG progressively from a URL.

**Parameters:**
- `url`: String - URL to fetch
- `onScan`: Function - Callback for new scans: `(scanLevel, dataURL, jpegData) => {}`
- `onComplete`: Function - Callback when complete: `(finalScanLevel) => {}`
- `onError`: Function - Error callback: `(error) => {}`

**Returns:** `Promise<void>`

**Example:**
```javascript
await fetchAndStreamJPEG(
    'https://example.com/image.jpg',
    (scanLevel, dataURL) => {
        console.log(`Scan ${scanLevel}`);
        document.getElementById('preview').src = dataURL;
    },
    (finalLevel) => {
        console.log(`Complete with ${finalLevel} scans`);
    },
    (error) => {
        console.error('Error:', error);
    }
);
```

#### `processFileStreaming(file, onScan, onComplete, onError, chunkSize)`

Process a File object progressively (simulating streaming).

**Parameters:**
- `file`: File - File object to process
- `onScan`: Function - Callback for new scans
- `onComplete`: Function - Completion callback
- `onError`: Function - Error callback
- `chunkSize`: Number - Size of chunks (default: 8192 bytes)

**Returns:** `Promise<void>`

**Example:**
```javascript
await processFileStreaming(
    file,
    (scanLevel, dataURL) => {
        previewImage.src = dataURL;
    },
    (finalLevel) => {
        console.log('Done:', finalLevel, 'scans');
    },
    (error) => {
        console.error(error);
    },
    8192  // 8KB chunks
);
```

## Complete Usage Example

### HTML
```html
<!DOCTYPE html>
<html>
<head>
    <title>JPEG Streaming Example</title>
</head>
<body>
    <input type="file" id="fileInput" accept="image/jpeg" />
    <div>Scan: <span id="scanLevel">0</span></div>
    <img id="preview" />
    
    <script src="image_web.js"></script>
    <script src="streaming_api.js"></script>
    <script src="app.js"></script>
</body>
</html>
```

### JavaScript (app.js)
```javascript
Module.onRuntimeInitialized = function() {
    document.getElementById('fileInput').addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        await processFileStreaming(
            file,
            (scanLevel, dataURL) => {
                document.getElementById('scanLevel').textContent = scanLevel;
                document.getElementById('preview').src = dataURL;
            },
            (finalLevel) => {
                console.log(`Processing complete: ${finalLevel} scans`);
            },
            (error) => {
                console.error('Error:', error);
            }
        );
    });
};
```

## Network Streaming Example

For real network streaming (e.g., with fetch):

```javascript
Module.onRuntimeInitialized = async function() {
    await fetchAndStreamJPEG(
        'https://example.com/large-progressive.jpg',
        (scanLevel, dataURL) => {
            // Update preview with each scan
            document.getElementById('preview').src = dataURL;
            document.getElementById('quality').textContent = 
                `Scan ${scanLevel} - Loading...`;
        },
        (finalLevel) => {
            document.getElementById('quality').textContent = 
                `Complete - ${finalLevel} scans`;
        },
        (error) => {
            alert('Failed to load image: ' + error.message);
        }
    );
};
```

## Performance Considerations

1. **Chunk Size**: Smaller chunks provide more frequent updates but may have higher overhead. 8KB-16KB is a good balance.

2. **Memory Management**: The API automatically manages buffers but respects a 10MB maximum limit for safety.

3. **Browser Compatibility**: Requires:
   - WebAssembly support
   - Fetch API with streaming support (for network streaming)
   - Modern browser (Chrome 43+, Firefox 52+, Safari 11+, Edge 16+)

## Backward Compatibility

The original `process_jpg()` function remains available and unchanged. Both APIs can be used in the same application:

```javascript
// Old file-based API (still works)
FS.writeFile('image.jpg', imageData);
ccall('process_jpg', 'number');

// New streaming API
const processor = new JPEGStreamProcessor();
processor.init();
processor.processChunk(chunk);
processor.cleanup();
```

## Building

To build the WASM module with streaming support:

```bash
# Production build
./build_jsk_web.sh

# Debug build with symbols
./build_jsk_web_debug.sh
```

Both scripts export the streaming functions automatically, including necessary runtime methods:
- `_malloc`, `_free` - Memory allocation
- `HEAPU8` - Memory heap access
- `ccall`, `cwrap` - C function calling
- All streaming API functions

## Testing

### Command Line Tests (Node.js)

Test the streaming API from the command line:

```bash
# Test streaming API with test.jpg
node test_streaming_node.js

# Test backward compatibility
node test_backward_compat_node.js
```

These tests verify the API works correctly and generates valid JPEG files.

### Browser Tests

See `streaming_example.html` for a complete working example with UI.

```bash
# Start local server
bun run serve

# Open in browser
open http://localhost:3000/streaming_example.html
open http://localhost:3000/test_streaming.html
open http://localhost:3000/test_backward_compatibility.html
```

## Error Handling

Always check return values and handle errors:

```javascript
const processor = new JPEGStreamProcessor();

if (!processor.init()) {
    console.error('Initialization failed');
    return;
}

try {
    const result = processor.processChunk(data);
    if (result) {
        // Handle new scan
    }
} catch (error) {
    console.error('Processing error:', error);
} finally {
    processor.cleanup();
}
```

## Limitations

1. Maximum buffer size: 10MB
2. Only progressive JPEG format is supported for streaming
3. Baseline JPEGs will return only one scan (the complete image)
4. Memory is managed automatically but large images may require significant RAM

## License

Same as the main project.
