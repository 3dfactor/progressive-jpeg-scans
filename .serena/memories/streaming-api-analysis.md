# JPEG Streaming API Implementation Analysis

## Current Codebase Structure

### Core C Module (jsk_web.c)
- **Global Variables**: `jpg_buff`, `size`, `cur_pos` (noted as problematic in comments)
- **Core Functions**: 
  - `read_one()`, `read_two()`: Byte reading utilities
  - `next_marker()`: JPEG marker detection
  - `skip_marker()`, `skip_SOS()`: Marker parsing utilities
- **Main Function**: `process_jpg()` - file-based, reads entire file at once
- **Output**: Generates scan_000.jpg, scan_001.jpg, etc.

### JavaScript Interface (file_selector.js)
- Uses Emscripten `ccall` to invoke `process_jpg()`
- Virtual FS file handling
- Base64 encoding for image display

### Build System
- Emscripten compilation with specific function exports
- Debug and production variants

## Required Streaming API

```c
int init_jpeg_stream();
int process_jpeg_stream(uint8_t* data, size_t data_size, uint8_t** jpeg_data, size_t* jpeg_size);
void cleanup_jpeg_stream();
```

## Key Implementation Challenges

1. **State Management**: Maintain streaming state across multiple function calls
2. **Memory Management**: Dynamic buffer expansion for incremental data
3. **Scan Detection**: Identify complete scans in partial JPEG data
4. **Backward Compatibility**: Preserve existing `process_jpg()` functionality
5. **Error Handling**: Robust handling of incomplete/malformed data streams
6. **WASM Compatibility**: Ensure Emscripten compilation compatibility

## Technical Considerations

- **JPEG Structure**: Progressive JPEGs have multiple SOS (Start of Scan) markers
- **Marker Parsing**: Need to detect SOS boundaries in partial data
- **Buffer Management**: Handle data that spans multiple calls
- **Memory Leaks**: Critical for WASM environment
- **Thread Safety**: Consider concurrent access patterns