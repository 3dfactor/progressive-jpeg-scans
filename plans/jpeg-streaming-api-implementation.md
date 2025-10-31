# JPEG Streaming API Implementation Plan

## Overview

This plan details the implementation of a streaming API for JPEG progressive scan processing in the existing C WebAssembly module. The new API will enable incremental processing of JPEG data while maintaining full backward compatibility with the existing `process_jpg()` function.

## Requirements

### Functional Requirements
1. **Streaming API Functions**:
   - `int init_jpeg_stream()` - Initialize streaming state
   - `int process_jpeg_stream(uint8_t* data, size_t data_size, uint8_t** jpeg_data, size_t* jpeg_size)` - Process incremental data
   - `void cleanup_jpeg_stream()` - Clean up streaming state

2. **Backward Compatibility**: Existing `process_jpg()` function must remain unchanged

3. **State Management**: Maintain parsing state across multiple `process_jpeg_stream()` calls

4. **Memory Management**: Dynamic buffer expansion with proper cleanup

5. **Error Handling**: Robust error handling for incomplete/malformed data

### Technical Requirements
1. **WebAssembly Compatibility**: Must compile with Emscripten
2. **Memory Safety**: No memory leaks in WASM environment
3. **Performance**: Efficient incremental processing
4. **JPEG Compliance**: Strict adherence to JPEG specification

## Architecture Design

### Data Structures

```c
typedef struct {
    uint8_t* buffer;          // Dynamic buffer for accumulated data
    size_t buffer_size;       // Current buffer capacity
    size_t data_length;       // Actual data in buffer
    size_t parse_position;     // Current parsing position
    uint8_t scan_count;       // Number of scans detected
    uint8_t initialized;      // Initialization state
    uint8_t jpeg_started;     // SOI marker detected
    uint8_t in_scan;         // Currently parsing a scan
} jpeg_stream_state_t;
```

### State Management Strategy

1. **Initialization**: `init_jpeg_stream()` creates and initializes state structure
2. **Data Accumulation**: `process_jpeg_stream()` appends data to dynamic buffer
3. **Incremental Parsing**: Parse markers as data becomes available
4. **Scan Detection**: Identify complete SOS boundaries
5. **Output Generation**: Return complete JPEG scans when detected
6. **Cleanup**: `cleanup_jpeg_stream()` frees all allocated memory

### Memory Management Strategy

1. **Dynamic Buffer**: Start with reasonable initial size (e.g., 64KB)
2. **Exponential Growth**: Double buffer size when needed
3. **Memory Tracking**: Track all allocations for cleanup
4. **WASM Considerations**: Use `malloc()`/`free()` compatible with Emscripten

## Implementation Tasks

### Phase 1: Foundation and Data Structures

#### Task 1.1: Create Streaming State Structure
- [ ] Define `jpeg_stream_state_t` structure
- [ ] Add global state pointer for streaming API
- [ ] Create state initialization constants

#### Task 1.2: Implement Memory Management Functions
- [ ] `ensure_buffer_capacity()` - Expand buffer as needed
- [ ] `init_stream_state()` - Initialize state structure
- [ ] `cleanup_stream_state()` - Free all allocated memory
- [ ] Add error handling for memory allocation failures

#### Task 1.3: Update Build Configuration
- [ ] Modify build scripts to export new functions
- [ ] Update Emscripten export list
- [ ] Test compilation with new exports

### Phase 2: Core Streaming Functions

#### Task 2.1: Implement init_jpeg_stream()
- [ ] Allocate and initialize state structure
- [ ] Set initial buffer capacity
- [ ] Reset all state variables
- [ ] Return appropriate error codes

#### Task 2.2: Implement cleanup_jpeg_stream()
- [ ] Free dynamic buffer
- [ ] Free state structure
- [ ] Reset global state pointer
- [ ] Handle multiple cleanup calls safely

#### Task 2.3: Create Streaming-Ready Parser Functions
- [ ] Adapt `read_one_stream()` for streaming buffer
- [ ] Adapt `read_two_stream()` for streaming buffer
- [ ] Adapt `next_marker_stream()` for incremental parsing
- [ ] Adapt `skip_marker_stream()` for streaming
- [ ] Adapt `skip_SOS_stream()` for streaming

### Phase 3: Main Streaming Logic

#### Task 3.1: Implement process_jpeg_stream() Core Logic
- [ ] Validate input parameters
- [ ] Append new data to buffer
- [ ] Parse available markers incrementally
- [ ] Handle partial markers at buffer boundaries

#### Task 3.2: Implement Scan Detection Logic
- [ ] Detect SOI (Start of Image) marker
- [ ] Detect SOS (Start of Scan) markers
- [ ] Track scan boundaries
- [ ] Handle incomplete scans gracefully

#### Task 3.3: Implement Output Generation
- [ ] Create complete JPEG data for detected scans
- [ ] Allocate output buffers
- [ ] Copy scan data with EOI marker
- [ ] Set output parameters correctly

### Phase 4: Error Handling and Edge Cases

#### Task 4.1: Implement Robust Error Handling
- [ ] Handle malformed JPEG data
- [ ] Detect buffer overflows
- [ ] Handle memory allocation failures
- [ ] Provide meaningful error codes

#### Task 4.2: Handle Edge Cases
- [ ] Empty data chunks
- [ ] Data spanning multiple calls
- [ ] Incomplete markers at end of buffer
- [ ] Multiple initialization/cleanup calls

#### Task 4.3: Add Validation Functions
- [ ] Validate JPEG format compliance
- [ ] Check for marker consistency
- [ ] Verify scan completeness

### Phase 5: Integration and Testing

#### Task 5.1: Ensure Backward Compatibility
- [ ] Verify existing `process_jpg()` unchanged
- [ ] Test both APIs independently
- [ ] Ensure no global variable conflicts
- [ ] Validate build process

#### Task 5.2: Create Test Framework
- [ ] Unit tests for each new function
- [ ] Integration tests for streaming workflow
- [ ] Performance benchmarks
- [ ] Memory leak detection

#### Task 5.3: Update JavaScript Interface
- [ ] Add streaming API bindings
- [ ] Create example usage code
- [ ] Update documentation
- [ ] Test browser compatibility

## Detailed Implementation

### Core Data Structures

```c
typedef struct {
    uint8_t* buffer;          // Dynamic data buffer
    size_t buffer_size;       // Total buffer capacity
    size_t data_length;       // Current data length
    size_t parse_position;     // Current parsing position
    size_t last_scan_pos;     // Position of last complete scan
    uint8_t scan_count;       // Number of scans found
    uint8_t initialized;      // Initialization flag
    uint8_t jpeg_started;     // SOI marker found
    uint8_t in_scan;         // Currently in scan data
    uint8_t need_more_data;   // Waiting for more data
} jpeg_stream_state_t;

// Global streaming state
static jpeg_stream_state_t* stream_state = NULL;
```

### Memory Management Implementation

```c
#define INITIAL_BUFFER_SIZE (64 * 1024)  // 64KB initial buffer
#define MAX_BUFFER_SIZE (10 * 1024 * 1024)  // 10MB max buffer

static int ensure_buffer_capacity(jpeg_stream_state_t* state, size_t required_size) {
    if (required_size <= state->buffer_size) {
        return 0;  // Buffer is large enough
    }
    
    // Calculate new size (double until sufficient)
    size_t new_size = state->buffer_size * 2;
    while (new_size < required_size && new_size < MAX_BUFFER_SIZE) {
        new_size *= 2;
    }
    
    if (new_size > MAX_BUFFER_SIZE) {
        return -1;  // Would exceed maximum size
    }
    
    uint8_t* new_buffer = realloc(state->buffer, new_size);
    if (new_buffer == NULL) {
        return -2;  // Allocation failed
    }
    
    state->buffer = new_buffer;
    state->buffer_size = new_size;
    return 0;
}
```

### Streaming Parser Functions

```c
static uint8_t read_one_stream(jpeg_stream_state_t* state) {
    if (state->parse_position >= state->data_length) {
        state->need_more_data = 1;
        return 0;  // Signal need for more data
    }
    return state->buffer[state->parse_position++];
}

static uint16_t read_two_stream(jpeg_stream_state_t* state) {
    if (state->parse_position + 1 >= state->data_length) {
        state->need_more_data = 1;
        return 0;  // Signal need for more data
    }
    
    uint16_t value = state->buffer[state->parse_position++] << 8;
    value += state->buffer[state->parse_position++];
    return value;
}
```

### Main Streaming Function Structure

```c
int process_jpeg_stream(uint8_t* data, size_t data_size, uint8_t** jpeg_data, size_t* jpeg_size) {
    // Validate inputs
    if (stream_state == NULL || data == NULL || jpeg_data == NULL || jpeg_size == NULL) {
        return -1;  // Invalid parameters
    }
    
    // Append new data to buffer
    if (ensure_buffer_capacity(stream_state, stream_state->data_length + data_size) != 0) {
        return -2;  // Buffer expansion failed
    }
    
    memcpy(stream_state->buffer + stream_state->data_length, data, data_size);
    stream_state->data_length += data_size;
    
    // Parse available data
    int result = parse_available_data(stream_state);
    
    // Check if we have a complete scan
    if (result == 1) {
        // Generate output JPEG
        return generate_scan_output(stream_state, jpeg_data, jpeg_size);
    }
    
    return 0;  // Need more data
}
```

## Error Codes

```c
#define JPEG_STREAM_SUCCESS           0
#define JPEG_STREAM_ERROR_INIT       -1
#define JPEG_STREAM_ERROR_PARAM      -2
#define JPEG_STREAM_ERROR_MEMORY     -3
#define JPEG_STREAM_ERROR_FORMAT     -4
#define JPEG_STREAM_ERROR_OVERFLOW   -5
#define JPEG_STREAM_NEED_MORE_DATA   1
#define JPEG_STREAM_SCAN_COMPLETE    2
```

## Testing Strategy

### Unit Tests
1. **Memory Management**: Test buffer expansion and cleanup
2. **Parser Functions**: Test marker detection with various inputs
3. **State Management**: Test state transitions
4. **Error Handling**: Test error conditions and recovery

### Integration Tests
1. **Complete Workflow**: Test full streaming process
2. **Progressive JPEGs**: Test with various progressive JPEG samples
3. **Edge Cases**: Test malformed data, empty chunks, etc.
4. **Performance**: Test with large files and many small chunks

### Compatibility Tests
1. **Backward Compatibility**: Ensure existing API unchanged
2. **Build Process**: Verify compilation with both old and new APIs
3. **WebAssembly**: Test in browser environment
4. **Memory Usage**: Monitor for leaks in WASM

## Build Configuration Updates

### Updated build scripts:
```bash
# Production build
emcc jsk_web.c -o image_web.js \
  -s EXPORTED_FUNCTIONS='["_process_jpg","_init_jpeg_stream","_process_jpeg_stream","_cleanup_jpeg_stream"]' \
  -s EXPORTED_RUNTIME_METHODS='ccall,cwrap'

# Debug build  
emcc jsk_web.c -g -o image_web.js \
  -s EXPORTED_FUNCTIONS='["_process_jpg","_init_jpeg_stream","_process_jpeg_stream","_cleanup_jpeg_stream"]' \
  -s EXPORTED_RUNTIME_METHODS='ccall,cwrap'
```

## JavaScript Integration Example

```javascript
// Streaming API usage
const streamState = ccall("init_jpeg_stream", "number");

function processChunk(chunk) {
    const result = ccall("process_jpeg_stream", "number", 
        ["array", "number"], 
        [chunk, chunk.length]);
    
    if (result === 2) {  // JPEG_STREAM_SCAN_COMPLETE
        // Get scan data
        const jpegPtr = allocate(...);  // Allocate output buffer
        const sizePtr = allocate(...);
        
        const getResult = ccall("get_scan_data", "number",
            ["number", "number"], 
            [jpegPtr, sizePtr]);
            
        // Process complete scan
        const scanData = new Uint8Array(getResult, size);
        // ... handle scan data
    }
}

// Cleanup when done
ccall("cleanup_jpeg_stream", "number");
```

## Performance Considerations

1. **Buffer Management**: Exponential growth minimizes reallocations
2. **Parsing Efficiency**: Incremental parsing avoids re-reading data
3. **Memory Usage**: Maximum buffer size prevents memory exhaustion
4. **WASM Optimization**: Minimize JavaScript-C boundary crossings

## Security Considerations

1. **Input Validation**: Validate all input parameters
2. **Buffer Bounds**: Prevent buffer overflows and underflows
3. **Memory Limits**: Enforce maximum buffer sizes
4. **Error Information**: Avoid exposing internal state in error messages

## Timeline Estimate

- **Phase 1**: 2-3 days (Foundation and data structures)
- **Phase 2**: 3-4 days (Core streaming functions)
- **Phase 3**: 4-5 days (Main streaming logic)
- **Phase 4**: 2-3 days (Error handling and edge cases)
- **Phase 5**: 3-4 days (Integration and testing)

**Total Estimated Time**: 14-19 days

## Risks and Mitigations

### High Risk
1. **Complex State Management**: Mitigate with thorough testing and state diagrams
2. **Memory Management in WASM**: Mitigate with careful allocation tracking and cleanup

### Medium Risk
1. **Performance Impact**: Mitigate with profiling and optimization
2. **JPEG Format Edge Cases**: Mitigate with comprehensive test coverage

### Low Risk
1. **Build Configuration**: Mitigate with incremental testing
2. **Backward Compatibility**: Mitigate with isolation of new code

## Success Criteria

1. **Functional**: All three streaming API functions work correctly
2. **Compatible**: Existing `process_jpg()` function unchanged
3. **Reliable**: Handles malformed data gracefully
4. **Efficient**: No memory leaks, reasonable performance
5. **Testable**: Comprehensive test coverage
6. **Documented**: Clear API documentation and examples

## Next Steps

1. Review and approve this implementation plan
2. Set up development environment with test framework
3. Begin Phase 1 implementation
4. Regular progress reviews and testing
5. Integration testing with existing codebase
6. Documentation and deployment preparation