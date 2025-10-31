# Detailed Streaming JPEG Progressive Scan Processing Implementation Plan

## Executive Summary

This plan provides comprehensive technical implementation details for adding streaming API functionality to the existing JPEG progressive scan processor. The implementation will add three new functions (`init_jpeg_stream()`, `process_jpeg_stream()`, `cleanup_jpeg_stream()`) while maintaining full backward compatibility with the existing `process_jpg()` function.

## Current State Analysis

### Existing Codebase Strengths
- **Solid JPEG Parsing Foundation**: The existing `jsk_web.c` has robust marker parsing logic with `read_one()`, `read_two()`, `next_marker()`, `skip_marker()`, and `skip_SOS()` functions
- **Streaming State Structure**: Already defined `jpeg_stream_state_t` with necessary fields for buffer management
- **WebAssembly Integration**: Working Emscripten build system with proper function exports
- **JPEG Specification Compliance**: Proper handling of JPEG markers including SOI, EOI, SOS, DRI, and restart markers

### Key Implementation Challenges
1. **Global Variable Conflicts**: Existing code uses global variables (`jpg_buff`, `size`, `cur_pos`) that need isolation
2. **Error Handling**: Current code uses `errorxt()` which calls `exit(1)` - incompatible with WASM streaming
3. **Memory Management**: Need safe buffer expansion without memory leaks in WASM environment
4. **Partial Marker Handling**: Markers spanning chunk boundaries require special handling

## Technical Architecture

### 1. Dual-API Design Pattern

```c
// Existing API (unchanged)
uint8_t process_jpg();

// New Streaming API
int init_jpeg_stream();
int process_jpeg_stream(uint8_t* data, size_t data_size, uint8_t** jpeg_data, size_t* jpeg_size);
void cleanup_jpeg_stream();
```

### 2. State Isolation Strategy

The implementation will use function context switching to avoid global variable conflicts:

```c
// Context structure for parsing operations
typedef struct {
    uint8_t* buffer;
    size_t buffer_size;
    size_t buffer_pos;
    int is_streaming;
} parse_context_t;

// Streaming-specific context
static parse_context_t stream_context = {0};
// File-based context (preserves existing behavior)
static parse_context_t file_context = {0};
```

### 3. Memory Management Architecture

```c
#define INITIAL_BUFFER_SIZE (64 * 1024)    // 64KB
#define MAX_BUFFER_SIZE (50 * 1024 * 1024) // 50MB
#define BUFFER_GROWTH_FACTOR 2

typedef struct {
    uint8_t* data;
    size_t capacity;
    size_t length;
    size_t parse_pos;
} dynamic_buffer_t;
```

## Phase-by-Phase Implementation Details

### Phase 1: Foundation and Refactoring (Tasks pjpg-scans-2, pjpg-scans-3)

#### 1.1 Extract Common Parsing Functions

**Objective**: Refactor existing parsing functions to work with context-based buffers instead of global variables.

**Implementation Steps**:

```c
// New context-aware parsing functions
static uint16_t read_two_context(parse_context_t* ctx) {
    if ((ctx->buffer_pos + 1) >= ctx->buffer_size) {
        return 0xFFFF; // Error indicator
    }
    uint16_t value = ctx->buffer[ctx->buffer_pos++] << 8;
    value += ctx->buffer[ctx->buffer_pos++];
    return value;
}

static uint8_t read_one_context(parse_context_t* ctx) {
    if (ctx->buffer_pos >= ctx->buffer_size) {
        return 0xFF; // Error indicator
    }
    return ctx->buffer[ctx->buffer_pos++];
}

static uint8_t next_marker_context(parse_context_t* ctx) {
    uint8_t c;
    
    // Find 0xFF byte
    do {
        c = read_one_context(ctx);
        if (c == 0xFF) break;
        if (ctx->buffer_pos >= ctx->buffer_size) return 0xFF; // Need more data
    } while (1);
    
    // Skip duplicate FF bytes
    do {
        c = read_one_context(ctx);
        if (c != 0xFF) break;
        if (ctx->buffer_pos >= ctx->buffer_size) return 0xFF; // Need more data
    } while (1);
    
    return c;
}
```

**Migration Strategy**:
- Keep original functions for backward compatibility
- Add new context-aware versions
- Update `process_jpg()` to use context-aware functions internally
- Add error return codes instead of `errorxt()` calls

#### 1.2 Enhanced Streaming State Management

**Objective**: Implement robust buffer management with proper error handling.

```c
typedef struct {
    dynamic_buffer_t input_buffer;
    dynamic_buffer_t output_buffer;
    int scan_count;
    int last_complete_scan_pos;
    uint8_t state; // INIT, PARSING, SCAN_COMPLETE, ERROR
    uint8_t soi_found;
    uint8_t need_more_data;
} jpeg_stream_state_t;

// Buffer management functions
static int ensure_buffer_capacity(dynamic_buffer_t* buf, size_t required) {
    if (required <= buf->capacity) return 0;
    
    size_t new_capacity = buf->capacity * BUFFER_GROWTH_FACTOR;
    while (new_capacity < required && new_capacity < MAX_BUFFER_SIZE) {
        new_capacity *= BUFFER_GROWTH_FACTOR;
    }
    
    if (new_capacity > MAX_BUFFER_SIZE) return -1; // Buffer overflow
    
    uint8_t* new_data = realloc(buf->data, new_capacity);
    if (!new_data) return -2; // Allocation failed
    
    buf->data = new_data;
    buf->capacity = new_capacity;
    return 0;
}

static void cleanup_buffer(dynamic_buffer_t* buf) {
    if (buf->data) {
        free(buf->data);
        buf->data = NULL;
    }
    buf->capacity = 0;
    buf->length = 0;
    buf->parse_pos = 0;
}
```

### Phase 2: Core Streaming Functions (Tasks pjpg-scans-4, pjpg-scans-5)

#### 2.1 init_jpeg_stream() Implementation

```c
int init_jpeg_stream() {
    // Check if already initialized
    if (stream_state.state != 0) {
        cleanup_jpeg_stream(); // Clean up previous session
    }
    
    // Initialize input buffer
    stream_state.input_buffer.capacity = INITIAL_BUFFER_SIZE;
    stream_state.input_buffer.data = malloc(INITIAL_BUFFER_SIZE);
    if (!stream_state.input_buffer.data) {
        return JPEG_STREAM_ERROR_MEMORY;
    }
    
    // Initialize output buffer
    stream_state.output_buffer.capacity = INITIAL_BUFFER_SIZE;
    stream_state.output_buffer.data = malloc(INITIAL_BUFFER_SIZE);
    if (!stream_state.output_buffer.data) {
        cleanup_jpeg_stream();
        return JPEG_STREAM_ERROR_MEMORY;
    }
    
    // Reset state
    stream_state.scan_count = 0;
    stream_state.last_complete_scan_pos = 0;
    stream_state.state = JPEG_STREAM_INITIALIZED;
    stream_state.soi_found = 0;
    stream_state.need_more_data = 0;
    
    return JPEG_STREAM_SUCCESS;
}
```

#### 2.2 process_jpeg_stream() Core Logic

```c
int process_jpeg_stream(uint8_t* data, size_t data_size, uint8_t** jpeg_data, size_t* jpeg_size) {
    // Input validation
    if (!data || !jpeg_data || !jpeg_size || data_size == 0) {
        return JPEG_STREAM_ERROR_PARAM;
    }
    
    if (stream_state.state != JPEG_STREAM_INITIALIZED && 
        stream_state.state != JPEG_STREAM_PARSING) {
        return JPEG_STREAM_ERROR_INIT;
    }
    
    // Append new data to input buffer
    if (ensure_buffer_capacity(&stream_state.input_buffer, 
                               stream_state.input_buffer.length + data_size) != 0) {
        return JPEG_STREAM_ERROR_MEMORY;
    }
    
    memcpy(stream_state.input_buffer.data + stream_state.input_buffer.length, 
           data, data_size);
    stream_state.input_buffer.length += data_size;
    
    stream_state.state = JPEG_STREAM_PARSING;
    
    // Parse available data
    int result = parse_incremental_data();
    
    // Check if we have a complete scan
    if (result == JPEG_STREAM_SCAN_COMPLETE) {
        return generate_scan_output(jpeg_data, jpeg_size);
    }
    
    return result;
}
```

#### 2.3 Incremental Data Parsing

```c
static int parse_incremental_data() {
    parse_context_t ctx = {
        .buffer = stream_state.input_buffer.data,
        .buffer_size = stream_state.input_buffer.length,
        .buffer_pos = stream_state.input_buffer.parse_pos,
        .is_streaming = 1
    };
    
    // Look for SOI if not found yet
    if (!stream_state.soi_found) {
        if (ctx.buffer_pos + 1 >= ctx.buffer_size) {
            return JPEG_STREAM_NEED_MORE_DATA;
        }
        
        uint16_t soi = read_two_context(&ctx);
        if (soi != 0xFFD8) {
            return JPEG_STREAM_ERROR_FORMAT;
        }
        
        stream_state.soi_found = 1;
        stream_state.last_complete_scan_pos = 2; // After SOI
    }
    
    // Parse markers
    while (ctx.buffer_pos < ctx.buffer_size) {
        uint8_t marker = next_marker_context(&ctx);
        
        if (marker == 0xFF) {
            // Need more data
            stream_state.input_buffer.parse_pos = ctx.buffer_pos;
            return JPEG_STREAM_NEED_MORE_DATA;
        }
        
        if (marker == M_SOS) {
            // Found start of scan
            int scan_end_pos = find_scan_end(&ctx);
            if (scan_end_pos == -1) {
                // Incomplete scan
                stream_state.input_buffer.parse_pos = ctx.buffer_pos;
                return JPEG_STREAM_NEED_MORE_DATA;
            }
            
            stream_state.scan_count++;
            stream_state.last_complete_scan_pos = scan_end_pos;
            stream_state.input_buffer.parse_pos = scan_end_pos;
            
            return JPEG_STREAM_SCAN_COMPLETE;
        }
        else if (marker == M_EOI) {
            // End of image
            stream_state.input_buffer.parse_pos = ctx.buffer_pos;
            return JPEG_STREAM_COMPLETE;
        }
        else {
            // Skip other markers
            if (!skip_marker_context(&ctx)) {
                stream_state.input_buffer.parse_pos = ctx.buffer_pos;
                return JPEG_STREAM_NEED_MORE_DATA;
            }
        }
    }
    
    stream_state.input_buffer.parse_pos = ctx.buffer_pos;
    return JPEG_STREAM_NEED_MORE_DATA;
}
```

### Phase 3: Scan Detection and Output (Tasks pjpg-scans-6, pjpg-scans-7)

#### 3.1 Scan Boundary Detection

```c
static int find_scan_end(parse_context_t* ctx) {
    size_t start_pos = ctx->buffer_pos;
    
    // Skip SOS marker header
    uint16_t sos_length = read_two_context(ctx);
    if (sos_length == 0xFFFF) return -1; // Need more data
    
    if (ctx->buffer_pos + sos_length - 2 > ctx->buffer_size) {
        ctx->buffer_pos = start_pos; // Rollback
        return -1; // Need more data
    }
    
    ctx->buffer_pos += sos_length - 2; // Skip SOS header
    
    // Find end of scan data
    while (ctx->buffer_pos < ctx->buffer_size) {
        uint8_t c = read_one_context(ctx);
        if (c == 0xFF) {
            // Potential marker
            uint8_t next_byte = read_one_context(ctx);
            if (next_byte == 0x00) {
                // Escaped FF in data, continue
                continue;
            }
            else if (next_byte >= 0xD0 && next_byte <= 0xD7) {
                // Restart marker, continue
                continue;
            }
            else {
                // Found next marker - end of scan
                ctx->buffer_pos -= 2; // Rollback to marker start
                return ctx->buffer_pos;
            }
        }
    }
    
    // Reached end of buffer without finding scan end
    ctx->buffer_pos = start_pos; // Rollback
    return -1; // Need more data
}
```

#### 3.2 Complete JPEG Generation

```c
static int generate_scan_output(uint8_t** jpeg_data, size_t* jpeg_size) {
    size_t scan_data_size = stream_state.last_complete_scan_pos;
    
    // Ensure output buffer capacity
    if (ensure_buffer_capacity(&stream_state.output_buffer, scan_data_size + 2) != 0) {
        return JPEG_STREAM_ERROR_MEMORY;
    }
    
    // Copy scan data
    memcpy(stream_state.output_buffer.data, 
           stream_state.input_buffer.data, 
           scan_data_size);
    
    // Add EOI marker
    stream_state.output_buffer.data[scan_data_size] = 0xFF;
    stream_state.output_buffer.data[scan_data_size + 1] = 0xD9;
    
    // Set output parameters
    *jpeg_data = stream_state.output_buffer.data;
    *jpeg_size = scan_data_size + 2;
    
    return stream_state.scan_count;
}
```

### Phase 4: Cleanup and Integration (Tasks pjpg-scans-8, pjpg-scans-9)

#### 4.1 cleanup_jpeg_stream() Implementation

```c
void cleanup_jpeg_stream() {
    cleanup_buffer(&stream_state.input_buffer);
    cleanup_buffer(&stream_state.output_buffer);
    
    // Reset state
    stream_state.scan_count = 0;
    stream_state.last_complete_scan_pos = 0;
    stream_state.state = 0;
    stream_state.soi_found = 0;
    stream_state.need_more_data = 0;
}
```

#### 4.2 Build Configuration Updates

**Updated build scripts**:

```bash
# build_jsk_web.sh
#!/bin/bash

emcc jsk_web.c -o image_web.js \
  -s EXPORTED_FUNCTIONS='["_process_jpg","_init_jpeg_stream","_process_jpeg_stream","_cleanup_jpeg_stream"]' \
  -s EXPORTED_RUNTIME_METHODS='ccall,cwrap' \
  -s ALLOW_MEMORY_GROWTH=1

# build_jsk_web_debug.sh  
#!/bin/bash

emcc jsk_web.c -g -o image_web.js \
  -s EXPORTED_FUNCTIONS='["_process_jpg","_init_jpeg_stream","_process_jpeg_stream","_cleanup_jpeg_stream"]' \
  -s EXPORTED_RUNTIME_METHODS='ccall,cwrap' \
  -s ALLOW_MEMORY_GROWTH=1
```

**Updated package.json**:

```json
{
  "scripts": {
    "build-wasm": "emcc jsk_web.c -o image_web.js -s EXPORTED_FUNCTIONS='[\\\"_process_jpg\\\",\\\"_init_jpeg_stream\\\",\\\"_process_jpeg_stream\\\",\\\"_cleanup_jpeg_stream\\\"]' -s EXPORTED_RUNTIME_METHODS='ccall,cwrap' -s ALLOW_MEMORY_GROWTH=1",
    "build-wasm-debug": "emcc jsk_web.c -g -o image_web.js -s EXPORTED_FUNCTIONS='[\\\"_process_jpg\\\",\\\"_init_jpeg_stream\\\",\\\"_process_jpeg_stream\\\",\\\"_cleanup_jpeg_stream\\\"]' -s EXPORTED_RUNTIME_METHODS='ccall,cwrap' -s ALLOW_MEMORY_GROWTH=1",
    "serve": "bun serve.js"
  }
}
```

## Error Handling Strategy

### Error Codes Definition

```c
#define JPEG_STREAM_SUCCESS           0
#define JPEG_STREAM_NEED_MORE_DATA    1
#define JPEG_STREAM_SCAN_COMPLETE     2
#define JPEG_STREAM_COMPLETE          3
#define JPEG_STREAM_ERROR_INIT       -1
#define JPEG_STREAM_ERROR_PARAM      -2
#define JPEG_STREAM_ERROR_MEMORY     -3
#define JPEG_STREAM_ERROR_FORMAT     -4
#define JPEG_STREAM_ERROR_OVERFLOW   -5
```

### Error Handling Principles

1. **Graceful Degradation**: Never call `exit()` in streaming mode
2. **State Recovery**: Maintain consistent state on errors
3. **Resource Cleanup**: Always clean up on error conditions
4. **Clear Error Codes**: Provide specific error information to JavaScript layer

## Memory Management Strategy

### Buffer Lifecycle Management

```c
// Buffer allocation with error handling
static int allocate_buffer(dynamic_buffer_t* buf, size_t initial_size) {
    buf->data = malloc(initial_size);
    if (!buf->data) return -1;
    
    buf->capacity = initial_size;
    buf->length = 0;
    buf->parse_pos = 0;
    return 0;
}

// Safe buffer expansion
static int expand_buffer(dynamic_buffer_t* buf, size_t required_size) {
    if (required_size > MAX_BUFFER_SIZE) return -1;
    
    size_t new_capacity = buf->capacity;
    while (new_capacity < required_size && new_capacity < MAX_BUFFER_SIZE) {
        new_capacity *= 2;
    }
    
    uint8_t* new_data = realloc(buf->data, new_capacity);
    if (!new_data) return -1;
    
    buf->data = new_data;
    buf->capacity = new_capacity;
    return 0;
}
```

### Memory Leak Prevention

1. **Initialization Checks**: Verify proper initialization before use
2. **Cleanup on Error**: Ensure all allocated memory is freed on errors
3. **Double-Free Protection**: Set pointers to NULL after freeing
4. **Buffer Size Limits**: Enforce maximum buffer sizes to prevent exhaustion

## Testing Strategy

### Unit Testing Framework

```c
// Test framework structure
typedef struct {
    const char* test_name;
    int (*test_func)(void);
} test_case_t;

// Example test cases
int test_buffer_expansion() {
    dynamic_buffer_t buf = {0};
    
    // Test initial allocation
    assert(allocate_buffer(&buf, 1024) == 0);
    assert(buf.capacity == 1024);
    assert(buf.data != NULL);
    
    // Test expansion
    assert(expand_buffer(&buf, 2048) == 0);
    assert(buf.capacity >= 2048);
    
    cleanup_buffer(&buf);
    return 0;
}

int test_marker_parsing() {
    // Test with known JPEG data
    uint8_t test_data[] = {0xFF, 0xD8, 0xFF, 0xDA, 0x00, 0x08};
    parse_context_t ctx = {
        .buffer = test_data,
        .buffer_size = sizeof(test_data),
        .buffer_pos = 0
    };
    
    uint16_t soi = read_two_context(&ctx);
    assert(soi == 0xFFD8);
    
    uint8_t marker = next_marker_context(&ctx);
    assert(marker == M_SOS);
    
    return 0;
}
```

### Integration Testing

1. **Progressive JPEG Samples**: Test with various progressive JPEG files
2. **Chunk Size Variations**: Test with different chunk sizes (1B, 1KB, 64KB)
3. **Malformed Data**: Test error handling with corrupted data
4. **Memory Stress**: Test with large files and many small chunks

### Performance Testing

```c
// Performance benchmark
void benchmark_streaming_performance() {
    const size_t test_size = 10 * 1024 * 1024; // 10MB
    const size_t chunk_size = 64 * 1024; // 64KB chunks
    
    clock_t start = clock();
    
    // Initialize streaming
    assert(init_jpeg_stream() == JPEG_STREAM_SUCCESS);
    
    // Process data in chunks
    for (size_t i = 0; i < test_size; i += chunk_size) {
        size_t current_chunk = (i + chunk_size > test_size) ? 
                               test_size - i : chunk_size;
        
        uint8_t* jpeg_data;
        size_t jpeg_size;
        int result = process_jpeg_stream(test_data + i, current_chunk, 
                                        &jpeg_data, &jpeg_size);
        
        // Handle results...
    }
    
    cleanup_jpeg_stream();
    
    clock_t end = clock();
    double time_spent = ((double)(end - start)) / CLOCKS_PER_SEC;
    printf("Processed %zu bytes in %.2f seconds (%.2f MB/s)\n", 
           test_size, time_spent, test_size / (1024.0 * 1024.0) / time_spent);
}
```

## JavaScript Integration

### Streaming API Wrapper

```javascript
class JPEGStreamProcessor {
    constructor() {
        this.initialized = false;
    }
    
    init() {
        const result = Module._init_jpeg_stream();
        if (result !== 0) {
            throw new Error(`Failed to initialize JPEG stream: ${result}`);
        }
        this.initialized = true;
    }
    
    processChunk(chunk) {
        if (!this.initialized) {
            throw new Error('JPEG stream not initialized');
        }
        
        // Allocate memory for chunk
        const chunkPtr = Module._malloc(chunk.length);
        Module.HEAPU8.set(chunk, chunkPtr);
        
        // Allocate output pointers
        const jpegDataPtr = Module._malloc(4);
        const jpegSizePtr = Module._malloc(4);
        
        try {
            const result = Module._process_jpeg_stream(
                chunkPtr, chunk.length, jpegDataPtr, jpegSizePtr
            );
            
            if (result === 2) { // JPEG_STREAM_SCAN_COMPLETE
                const jpegDataPtrVal = Module.getValue(jpegDataPtr, '*');
                const jpegSizeVal = Module.getValue(jpegSizePtr, '*');
                
                const jpegData = new Uint8Array(
                    Module.HEAPU8.buffer, 
                    jpegDataPtrVal, 
                    jpegSizeVal
                );
                
                // Copy data to avoid WASM memory issues
                const jpegCopy = new Uint8Array(jpegData);
                
                return {
                    scanLevel: result,
                    jpegData: jpegCopy,
                    complete: false
                };
            }
            else if (result === 3) { // JPEG_STREAM_COMPLETE
                return {
                    scanLevel: result,
                    jpegData: null,
                    complete: true
                };
            }
            else if (result === 1) { // JPEG_STREAM_NEED_MORE_DATA
                return {
                    scanLevel: 0,
                    jpegData: null,
                    complete: false,
                    needMoreData: true
                };
            }
            else {
                throw new Error(`JPEG stream error: ${result}`);
            }
        }
        finally {
            // Clean up allocated memory
            Module._free(chunkPtr);
            Module._free(jpegDataPtr);
            Module._free(jpegSizePtr);
        }
    }
    
    cleanup() {
        if (this.initialized) {
            Module._cleanup_jpeg_stream();
            this.initialized = false;
        }
    }
}

// Usage example
async function processProgressiveJPEG(url) {
    const response = await fetch(url);
    const reader = response.body.getReader();
    
    const processor = new JPEGStreamProcessor();
    processor.init();
    
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            
            const result = processor.processChunk(value);
            
            if (result.jpegData) {
                // Display the scan
                displayJPEG(result.jpegData, result.scanLevel);
            }
            
            if (result.complete) {
                console.log('JPEG processing complete');
                break;
            }
        }
    }
    finally {
        processor.cleanup();
    }
}
```

## Backward Compatibility Considerations

### Preservation of Existing API

1. **No Global Variable Changes**: Existing global variables remain unchanged
2. **Function Signature Preservation**: `process_jpg()` signature unchanged
3. **Build Compatibility**: Existing build scripts continue to work
4. **Runtime Behavior**: File-based processing behavior identical

### Migration Path

1. **Gradual Adoption**: Users can adopt streaming API at their own pace
2. **Side-by-Side Usage**: Both APIs can be used in the same application
3. **Feature Parity**: Streaming API provides all capabilities of file-based API

## Risk Assessment and Mitigation

### High-Risk Areas

1. **Memory Management in WASM**
   - **Risk**: Memory leaks causing browser crashes
   - **Mitigation**: Comprehensive testing with memory profiling tools
   - **Monitoring**: Implement memory usage tracking

2. **Complex State Management**
   - **Risk**: State corruption leading to incorrect parsing
   - **Mitigation**: State machine validation and comprehensive testing
   - **Recovery**: Implement state reset mechanisms

3. **Performance Impact**
   - **Risk**: Streaming overhead affecting performance
   - **Mitigation**: Performance benchmarking and optimization
   - **Fallback**: Provide file-based API as fallback

### Medium-Risk Areas

1. **JPEG Format Edge Cases**
   - **Risk**: Malformed JPEGs causing crashes
   - **Mitigation**: Robust error handling and input validation
   - **Testing**: Extensive test corpus of edge cases

2. **Browser Compatibility**
   - **Risk**: WASM compatibility issues
   - **Mitigation**: Cross-browser testing
   - **Fallback**: Graceful degradation for unsupported browsers

## Implementation Timeline

### Phase 1: Foundation (3-4 days)
- Day 1-2: Refactor parsing functions and implement context-aware versions
- Day 3-4: Implement enhanced streaming state management and buffer functions

### Phase 2: Core Functions (4-5 days)
- Day 1-2: Implement `init_jpeg_stream()` and `cleanup_jpeg_stream()`
- Day 3-4: Implement `process_jpeg_stream()` core logic
- Day 5: Implement incremental data parsing

### Phase 3: Scan Detection (3-4 days)
- Day 1-2: Implement scan boundary detection
- Day 3-4: Implement complete JPEG generation and output

### Phase 4: Integration (2-3 days)
- Day 1: Update build configuration and exports
- Day 2-3: Create JavaScript integration and examples

### Phase 5: Testing (3-4 days)
- Day 1-2: Unit and integration testing
- Day 3-4: Performance testing and optimization

**Total Estimated Time**: 15-20 days

## Success Criteria

### Functional Requirements
- [ ] All three streaming API functions implemented and working
- [ ] Backward compatibility with existing `process_jpg()` maintained
- [ ] Proper handling of progressive JPEGs with multiple scans
- [ ] Robust error handling for malformed data

### Performance Requirements
- [ ] Memory usage stays within reasonable bounds (< 50MB for typical images)
- [ ] Processing speed comparable to file-based API
- [ ] No memory leaks in extended usage scenarios

### Quality Requirements
- [ ] Comprehensive test coverage (> 90%)
- [ ] Clear documentation and examples
- [ ] Cross-browser compatibility
- [ ] Production-ready error handling

## Next Steps

1. **Review and Approve**: Review this detailed implementation plan
2. **Environment Setup**: Prepare development environment with test framework
3. **Begin Phase 1**: Start with foundation refactoring work
4. **Regular Reviews**: Conduct code reviews after each phase
5. **Integration Testing**: Test with real progressive JPEG samples
6. **Documentation**: Create comprehensive API documentation
7. **Deployment**: Prepare for production deployment

This implementation plan provides a comprehensive roadmap for adding streaming functionality while maintaining the robustness and reliability of the existing codebase.