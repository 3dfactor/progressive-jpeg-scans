# Stream-based JPEG Progressive Scan Processing

## Why

Progressive JPEG images are designed to render incrementally, showing increasing levels of detail as more data becomes available. However, the current implementation requires the complete file before any processing can occur, defeating the purpose of progressive JPEGs in real-world web applications where images are loaded over networks. This limitation prevents developers from providing users with preview images during loading, resulting in poor user experience on slow connections.

## Problem Statement

The current `jsk_web.c` implementation processes JPEG data as complete files, requiring the entire JPEG to be available before processing can begin. This limits its usefulness for real-time streaming scenarios where JPEG data is being progressively loaded from a server.

## Proposed Solution

Transform the WASM module to accept incremental JPEG data streams and return:
1. The highest complete scan level detected (as a complete JPEG with proper EOI marker)
2. The scan level number (0 if no complete scan detected)

This enables JavaScript applications to display usable image data as soon as enough of the progressive JPEG has been loaded, rather than waiting for the complete file.

## Key Changes Required

1. **API Change**: Replace file-based `_process_jpg()` with stream-based `_process_jpeg_stream()`
2. **Memory Management**: Support incremental data accumulation and processing
3. **Scan Detection**: Identify complete scan boundaries in partial data
4. **Output Format**: Return both JPEG data and scan level to JavaScript
5. **State Management**: Maintain processing state across multiple data chunks

## Benefits

- **Real-time Preview**: Display images as they load
- **Progressive Enhancement**: Better user experience for slow connections
- **Bandwidth Efficiency**: Process and display data without waiting for complete download
- **Backward Compatibility**: Existing file-based functionality can be preserved

## Technical Approach

The solution will modify the core JPEG parsing logic to:
- Accept data chunks instead of complete files
- Maintain internal state between processing calls
- Detect when enough data is available for a complete scan
- Return properly terminated JPEG data for the highest complete scan
- Provide scan level information for JavaScript-side decision making