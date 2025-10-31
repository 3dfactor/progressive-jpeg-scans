# Stream-based JPEG Processing Design

## Architecture Overview

The current file-based processing architecture will be enhanced with a streaming interface while maintaining backward compatibility.

## Current Architecture

```
JavaScript → _process_jpg() → File I/O → JPEG Parsing → Multiple Scan Files
```

## Proposed Architecture

```
JavaScript → _process_jpeg_stream() → Memory Buffer → JPEG Parsing → Scan Detection → Return Data + Level
```

## Key Design Decisions

### 1. Dual Interface Approach
- Keep existing `_process_jpg()` for backward compatibility
- Add new `_process_jpeg_stream()` for streaming use cases
- Both functions share core parsing logic

### 2. State Management
- Global state variables will be enhanced to track:
  - Current buffer position
  - Accumulated data size
  - Last complete scan level
  - Processing state (initial, streaming, complete)

### 3. Memory Strategy
- Dynamic buffer expansion as new data arrives
- Efficient memory reuse between processing calls
- Proper cleanup to prevent WASM memory leaks

### 4. Scan Detection Algorithm
- Parse incoming data for SOS (Start of Scan) markers
- Track scan boundaries in partial data
- Identify when a complete scan is available
- Generate properly terminated JPEG for highest complete scan

### 5. API Design

#### C Interface
```c
// Initialize streaming session
int init_jpeg_stream();

// Process data chunk
// Returns: scan level (0 if no complete scan)
// Output: jpeg_data pointer contains complete scan data
int process_jpeg_stream(uint8_t* data, size_t data_size, uint8_t** jpeg_data, size_t* jpeg_size);

// Cleanup streaming session
void cleanup_jpeg_stream();
```

#### JavaScript Interface
```javascript
// Initialize streaming
Module._init_jpeg_stream();

// Process each chunk
const result = Module._process_jpeg_stream(dataPtr, dataSize);
const scanLevel = result;
const jpegData = Module.getJpegData(); // Helper function

// Cleanup when done
Module._cleanup_jpeg_stream();
```

## Implementation Strategy

### Phase 1: Core Streaming Logic
1. Extract common parsing functions from `process_jpg()`
2. Implement state management for streaming
3. Create incremental data processing logic

### Phase 2: Scan Detection
1. Implement scan boundary detection in partial data
2. Add logic to generate complete JPEG from partial data
3. Handle edge cases (malformed data, incomplete scans)

### Phase 3: JavaScript Integration
1. Update Emscripten exports
2. Create JavaScript helper functions
3. Update build configuration

### Phase 4: Testing & Optimization
1. Test with various progressive JPEG samples
2. Optimize memory usage and performance
3. Ensure backward compatibility

## Error Handling Strategy

- Graceful handling of incomplete/malformed data
- Clear error codes for JavaScript side
- Automatic cleanup on errors
- Validation of data integrity

## Performance Considerations

- Minimize memory allocations during streaming
- Efficient buffer management
- Fast scan boundary detection
- Minimal overhead for small data chunks