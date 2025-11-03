# Simplified JPEG Progressive Scan API

This document describes the simplified WebAssembly API for processing progressive JPEG files to extract individual scan levels.

## Overview

The simplified API provides a stateless, single-function interface for processing complete JPEG data. This approach eliminates the need for streaming state management and enables concurrent processing of multiple JPEG files.

## Key Features

- **Stateless Processing**: Each function call is self-contained with no persistent state
- **Self-Contained Memory Management**: All memory allocation and cleanup handled internally
- **Single Function Interface**: Simple `process_jpeg_data()` function for all operations
- **Multi-JPEG Support**: JavaScript can manage multiple concurrent processing operations
- **Error Handling**: Comprehensive error codes and validation

## API Reference

### C Function

```c
int process_jpeg_data(const uint8_t *data, size_t data_size,
                     uint8_t **output_data, size_t *output_size);
```

**Parameters:**
- `data`: Pointer to complete JPEG data buffer
- `data_size`: Size of the JPEG data in bytes
- `output_data`: Pointer to receive allocated output JPEG data (caller must free)
- `output_size`: Pointer to receive size of output data

**Returns:**
- Positive number: Scan level (1-based, e.g., 1 = first scan, 2 = second scan)
- `0`: No complete scans found
- Negative number: Error code (see Error Codes below)

**Memory Management:**
- Input data: Caller allocates and manages
- Output data: Function allocates, caller must free using `free()`

### JavaScript Class

```javascript
class SimplifiedJPEGProcessor {
    async load()
    async processJpeg(data)
    isReady()
}
```

#### Methods

**`async load()`**
Loads the WebAssembly module. Must be called before processing.

**`async processJpeg(data)`**
Processes complete JPEG data to extract the highest scan level.

**Parameters:**
- `data`: `Uint8Array` or `ArrayBuffer` containing complete JPEG data

**Returns:**
```javascript
{
    scanLevel: number,    // Scan level (0 if no scans, >0 for scan number)
    jpegData: Uint8Array // Complete JPEG for the highest scan (null if no scans)
}
```

**`isReady()`**
Returns `true` if the WASM module is loaded and ready.

## Usage Examples

### JavaScript (Browser)

```javascript
// Initialize processor
const processor = new SimplifiedJPEGProcessor();
await processor.load();

// Process a file
const fileInput = document.getElementById('fileInput');
const file = fileInput.files[0];
const arrayBuffer = await file.arrayBuffer();

const result = await processor.processJpeg(arrayBuffer);

if (result.scanLevel > 0) {
    console.log(`Found scan level: ${result.scanLevel}`);
    console.log(`Output size: ${result.jpegData.length} bytes`);
    
    // Create image from result
    const blob = new Blob([result.jpegData], { type: 'image/jpeg' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.src = url;
} else {
    console.log('No complete scans found');
}
```

### JavaScript (Node.js)

```javascript
const fs = require('fs');
const SimplifiedJPEGProcessor = require('./simplified_wrapper.js');

async function processFile(filename) {
    const processor = new SimplifiedJPEGProcessor();
    await processor.load();
    
    const fileBuffer = fs.readFileSync(filename);
    const result = await processor.processJpeg(fileBuffer);
    
    if (result.scanLevel > 0) {
        console.log(`${filename}: Scan ${result.scanLevel}, ${result.jpegData.length} bytes`);
        fs.writeFileSync(`output_scan_${result.scanLevel}.jpg`, result.jpegData);
    } else {
        console.log(`${filename}: No complete scans`);
    }
}
```

## Error Codes

| Code | Meaning |
|------|---------|
| `-1` | Invalid parameters (null pointers, zero size) |
| `-2` | Invalid JPEG data (not a JPEG file) |
| `-3` | Memory allocation failed |
| `-4` | Incomplete JPEG data (truncated) |
| `-5` | No complete scans found |

## Build Instructions

### Production Build

```bash
bun run build-wasm-simplified
```

### Debug Build

```bash
bun run build-wasm-simplified-debug
```

### Build All

```bash
bun run build-all
```

## File Structure

```
├── jsk_web.c                    # Simplified C implementation
├── simplified_wrapper.js          # JavaScript wrapper
├── jsk_web_simplified.wasm       # Compiled WebAssembly module
├── test_simplified_api.html       # Browser test page
├── test_simplified_node.js       # Node.js test script
└── SIMPLIFIED_API.md            # This documentation
```

## Migration from Streaming API

### Old Streaming API
```javascript
// Old approach - requires state management
await processor.init();
const result1 = await processor.processChunk(chunk1);
const result2 = await processor.processChunk(chunk2);
// ... more chunks
processor.cleanup();
```

### New Simplified API
```javascript
// New approach - single call
await processor.load();
const result = await processor.processJpeg(completeData);
```

## Performance Considerations

### Memory Usage
- **Input**: Complete JPEG data must be available in memory
- **Output**: Additional memory for generated scan JPEG
- **Temporary**: Memory allocated during processing is freed before return

### Processing Speed
- **Single Pass**: Processes entire JPEG in one pass
- **No State Overhead**: No incremental state management
- **Concurrent Processing**: Multiple JPEGs can be processed simultaneously

## Browser Compatibility

The simplified API requires:
- WebAssembly support
- `fetch` API for loading WASM module
- `Promise` support

Supported browsers:
- Chrome 57+
- Firefox 52+
- Safari 11+
- Edge 16+

## Testing

### Browser Testing
Open `test_simplified_api.html` in a browser to test the API interactively.

### Node.js Testing
```bash
node test_simplified_node.js
```

## Comparison with Legacy API

| Feature | Legacy Streaming | Simplified API |
|---------|----------------|----------------|
| State Management | Required (global state) | None (stateless) |
| Function Calls | Multiple (init + process + cleanup) | Single (processJpeg) |
| Memory Management | Manual cleanup | Automatic |
| Concurrent Processing | Limited | Full support |
| Code Complexity | High | Low |
| Bundle Size | Larger | Smaller |

## Troubleshooting

### Common Issues

**WASM Module Fails to Load**
- Ensure `jsk_web_simplified.wasm` is served correctly
- Check MIME type is `application/wasm`
- Verify CORS headers if loading from different domain

**Memory Allocation Errors**
- Check available memory
- Reduce image size or process in batches
- Ensure 64-bit browser

**Processing Fails with Invalid Data**
- Verify input is valid JPEG file
- Check file is not corrupted
- Ensure complete file (not truncated)

### Debug Mode

Use the debug build for development:
```bash
bun run build-wasm-simplified-debug
```

This includes debug symbols and disables optimizations for easier debugging.