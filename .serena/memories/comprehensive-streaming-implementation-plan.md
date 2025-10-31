# Comprehensive JPEG Streaming API Implementation Plan

## Executive Summary

This plan provides detailed technical implementation guidance for adding streaming API functionality to the existing JPEG progressive scan processor. The implementation will introduce three new functions while maintaining full backward compatibility with the existing `process_jpg()` function.

## Current State Assessment

### Existing Codebase Analysis
- **Solid Foundation**: Robust JPEG marker parsing with `read_one()`, `read_two()`, `next_marker()`, `skip_marker()`, `skip_SOS()`
- **Streaming Structure**: Basic `jpeg_stream_state_t` already defined in `jsk_web.c` (lines 61-71)
- **WebAssembly Ready**: Working Emscripten build system with proper function exports
- **Global Variables**: Current limitation - uses global `jpg_buff`, `size`, `cur_pos` (noted as problematic in comments)

### Implementation Status
- ✅ Streaming state structure defined
- ❌ Streaming functions not implemented
- ❌ Build configuration not updated for new exports
- ❌ JavaScript integration not updated

## Technical Architecture

### 1. Dual-API Design Pattern

**Key Principle**: Complete isolation between streaming and file-based APIs

```c
// Existing API (preserved exactly)
uint8_t process_jpg();

// New Streaming API
int init_jpeg_stream();
int process_jpeg_stream(uint8_t* data, size_t data_size, uint8_t** jpeg_data, size_t* jpeg_size);
void cleanup_jpeg_stream();
```

### 2. Context-Based Parsing Strategy

**Problem**: Global variables cause conflicts between APIs
**Solution**: Context-based parsing with separate function implementations

```c
// Enhanced streaming state structure (building on existing definition)
typedef struct {
    // Input buffer management
    uint8_t* input_buffer;
    size_t input_capacity;
    size_t input_length;
    size_t parse_position;
    
    // Output buffer management
    uint8_t* output_buffer;
    size_t output_capacity;
    
    // Scan tracking
    int scan_count;
    size_t last_scan_end_pos;
    
    // State machine
    uint8_t parsing_state;  // INIT, PARSING, SCAN_FOUND, ERROR
    uint8_t soi_found;      // Start of Image detected
    uint8_t need_more_data; // Waiting for more data
    
    // Error handling
    int last_error_code;
    char error_message[256];
} jpeg_stream_state_t;

// Global streaming state (isolated from file-based globals)
static jpeg_stream_state_t g_stream_state = {0};
```

### 3. Memory Management Architecture

```c
// Buffer management constants
#define INITIAL_BUFFER_SIZE    (64 * 1024)    // 64KB
#define MAX_BUFFER_SIZE        (50 * 1024 * 1024) // 50MB
#define BUFFER_GROWTH_FACTOR  2

// Error codes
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

## Phase-by-Phase Implementation Details

### Phase 1: Foundation and Refactoring (3-4 days)

#### Task 1.1: Extract Context-Aware Parsing Functions

**Objective**: Refactor existing parsing functions to work with streaming buffers instead of global variables.

**Implementation Details**:

```c
// New context-aware parsing functions (non-terminating on error)
static uint16_t read_two_stream(jpeg_stream_state_t* state) {
    if ((state->parse_position + 1) >= state->input_length) {
        state->need_more_data = 1;
        return 0xFFFF; // Error indicator
    }
    uint16_t value = state->input_buffer[state->parse_position++] << 8;
    value += state->input_buffer[state->parse_position++];
    return value;
}

static uint8_t read_one_stream(jpeg_stream_state_t* state) {
    if (state->parse_position >= state->input_length) {
        state->need_more_data = 1;
        return 0xFF; // Error indicator
    }
    return state->input_buffer[state->parse_position++];
}

static uint8_t next_marker_stream(jpeg_stream_state_t* state) {
    uint8_t c;
    
    // Find 0xFF byte with error handling
    do {
        c = read_one_stream(state);
        if (state->need_more_data) return 0xFF;
        if (c == 0xFF) break;
    } while (1);
    
    // Skip duplicate FF bytes
    do {
        c = read_one_stream(state);
        if (state->need_more_data) return 0xFF;
        if (c != 0xFF) break;
    } while (1);
    
    return c;
}

static int skip_marker_stream(jpeg_stream_state_t* state) {
    uint16_t length = read_two_stream(state);
    if (state->need_more_data) return 0;
    
    if (length < 2) {
        state->last_error_code = JPEG_STREAM_ERROR_FORMAT;
        return 0;
    }
    length -= 2;
    
    if (state->parse_position + length > state->input_length) {
        state->need_more_data = 1;
        return 0;
    }
    
    state->parse_position += length;
    return 1; // Success
}

static int find_scan_end_stream(jpeg_stream_state_t* state) {
    size_t start_pos = state->parse_position;
    
    // Skip SOS header
    uint16_t sos_length = read_two_stream(state);
    if (state->need_more_data) return -1;
    
    if (state->parse_position + sos_length - 2 > state->input_length) {
        state->parse_position = start_pos;
        state->need_more_data = 1;
        return -1;
    }
    
    state->parse_position += sos_length - 2;
    
    // Parse scan data until next marker
    while (state->parse_position < state->input_length) {
        uint8_t c = read_one_stream(state);
        if (state->need_more_data) break;
        
        if (c == 0xFF) {
            uint8_t next_byte = read_one_stream(state);
            if (state->need_more_data) break;
            
            if (next_byte == 0x00) {
                continue; // Escaped FF
            }
            else if (next_byte >= 0xD0 && next_byte <= 0xD7) {
                continue; // Restart marker
            }
            else {
                // Found next marker - end of scan
                state->parse_position -= 2; // Rollback
                return state->parse_position;
            }
        }
    }
    
    // Incomplete scan
    state->parse_position = start_pos;
    state->need_more_data = 1;
    return -1;
}
```

#### Task 1.2: Implement Buffer Management Functions

```c
static int ensure_input_capacity(jpeg_stream_state_t* state, size_t required) {
    if (required <= state->input_capacity) {
        return JPEG_STREAM_SUCCESS;
    }
    
    size_t new_capacity = state->input_capacity * BUFFER_GROWTH_FACTOR;
    while (new_capacity < required && new_capacity < MAX_BUFFER_SIZE) {
        new_capacity *= BUFFER_GROWTH_FACTOR;
    }
    
    if (new_capacity > MAX_BUFFER_SIZE) {
        snprintf(state->error_message, sizeof(state->error_message),
                "Input buffer would exceed maximum size of %d bytes", MAX_BUFFER_SIZE);
        return JPEG_STREAM_ERROR_OVERFLOW;
    }
    
    uint8_t* new_buffer = realloc(state->input_buffer, new_capacity);
    if (!new_buffer) {
        strcpy(state->error_message, "Failed to allocate input buffer memory");
        return JPEG_STREAM_ERROR_MEMORY;
    }
    
    state->input_buffer = new_buffer;
    state->input_capacity = new_capacity;
    return JPEG_STREAM_SUCCESS;
}

static int ensure_output_capacity(jpeg_stream_state_t* state, size_t required) {
    if (required <= state->output_capacity) {
        return JPEG_STREAM_SUCCESS;
    }
    
    size_t new_capacity = state->output_capacity * BUFFER_GROWTH_FACTOR;
    while (new_capacity < required && new_capacity < MAX_BUFFER_SIZE) {
        new_capacity *= BUFFER_GROWTH_FACTOR;
    }
    
    if (new_capacity > MAX_BUFFER_SIZE) {
        snprintf(state->error_message, sizeof(state->error_message),
                "Output buffer would exceed maximum size of %d bytes", MAX_BUFFER_SIZE);
        return JPEG_STREAM_ERROR_OVERFLOW;
    }
    
    uint8_t* new_buffer = realloc(state->output_buffer, new_capacity);
    if (!new_buffer) {
        strcpy(state->error_message, "Failed to allocate output buffer memory");
        return JPEG_STREAM_ERROR_MEMORY;
    }
    
    state->output_buffer = new_buffer;
    state->output_capacity = new_capacity;
    return JPEG_STREAM_SUCCESS;
}

static void cleanup_stream_state(jpeg_stream_state_t* state) {
    if (state->input_buffer) {
        free(state->input_buffer);
        state->input_buffer = NULL;
    }
    if (state->output_buffer) {
        free(state->output_buffer);
        state->output_buffer = NULL;
    }
    
    state->input_capacity = 0;
    state->input_length = 0;
    state->parse_position = 0;
    state->output_capacity = 0;
    state->scan_count = 0;
    state->last_scan_end_pos = 0;
    state->parsing_state = 0;
    state->soi_found = 0;
    state->need_more_data = 0;
    state->last_error_code = JPEG_STREAM_SUCCESS;
    state->error_message[0] = '\0';
}
```

### Phase 2: Core Streaming Functions (4-5 days)

#### Task 2.1: Implement init_jpeg_stream()

```c
int init_jpeg_stream() {
    // Clean up any existing session
    if (g_stream_state.parsing_state != 0) {
        cleanup_stream_state(&g_stream_state);
    }
    
    // Initialize input buffer
    g_stream_state.input_capacity = INITIAL_BUFFER_SIZE;
    g_stream_state.input_buffer = malloc(INITIAL_BUFFER_SIZE);
    if (!g_stream_state.input_buffer) {
        strcpy(g_stream_state.error_message, "Failed to allocate initial input buffer");
        g_stream_state.parsing_state = 4; // ERROR
        return JPEG_STREAM_ERROR_MEMORY;
    }
    
    // Initialize output buffer
    g_stream_state.output_capacity = INITIAL_BUFFER_SIZE;
    g_stream_state.output_buffer = malloc(INITIAL_BUFFER_SIZE);
    if (!g_stream_state.output_buffer) {
        free(g_stream_state.input_buffer);
        g_stream_state.input_buffer = NULL;
        strcpy(g_stream_state.error_message, "Failed to allocate initial output buffer");
        g_stream_state.parsing_state = 4; // ERROR
        return JPEG_STREAM_ERROR_MEMORY;
    }
    
    // Reset all state variables
    g_stream_state.input_length = 0;
    g_stream_state.parse_position = 0;
    g_stream_state.scan_count = 0;
    g_stream_state.last_scan_end_pos = 0;
    g_stream_state.parsing_state = 1; // INIT
    g_stream_state.soi_found = 0;
    g_stream_state.need_more_data = 0;
    g_stream_state.last_error_code = JPEG_STREAM_SUCCESS;
    g_stream_state.error_message[0] = '\0';
    
    return JPEG_STREAM_SUCCESS;
}
```

#### Task 2.2: Implement process_jpeg_stream() Core Logic

```c
int process_jpeg_stream(uint8_t* data, size_t data_size, uint8_t** jpeg_data, size_t* jpeg_size) {
    // Input validation
    if (!data || !jpeg_data || !jpeg_size) {
        strcpy(g_stream_state.error_message, "Invalid parameters: null pointers");
        g_stream_state.last_error_code = JPEG_STREAM_ERROR_PARAM;
        return JPEG_STREAM_ERROR_PARAM;
    }
    
    if (data_size == 0) {
        strcpy(g_stream_state.error_message, "Invalid parameters: zero data size");
        g_stream_state.last_error_code = JPEG_STREAM_ERROR_PARAM;
        return JPEG_STREAM_ERROR_PARAM;
    }
    
    if (g_stream_state.parsing_state == 4) { // ERROR
        return g_stream_state.last_error_code;
    }
    
    if (g_stream_state.parsing_state == 0) { // INIT
        g_stream_state.parsing_state = 2; // PARSING
    }
    
    // Append new data to input buffer
    int result = ensure_input_capacity(&g_stream_state, 
                                  g_stream_state.input_length + data_size);
    if (result != JPEG_STREAM_SUCCESS) {
        g_stream_state.parsing_state = 4; // ERROR
        g_stream_state.last_error_code = result;
        return result;
    }
    
    memcpy(g_stream_state.input_buffer + g_stream_state.input_length, 
           data, data_size);
    g_stream_state.input_length += data_size;
    
    // Parse available data
    result = parse_incremental_jpeg_data(&g_stream_state);
    
    // Generate output if scan found
    if (result == JPEG_STREAM_SCAN_COMPLETE) {
        return generate_complete_jpeg_output(&g_stream_state, jpeg_data, jpeg_size);
    }
    
    return result;
}

static int parse_incremental_jpeg_data(jpeg_stream_state_t* state) {
    // Look for SOI if not found yet
    if (!state->soi_found) {
        if (state->parse_position + 1 >= state->input_length) {
            state->need_more_data = 1;
            return JPEG_STREAM_NEED_MORE_DATA;
        }
        
        uint16_t soi = read_two_stream(state);
        if (state->need_more_data) {
            return JPEG_STREAM_NEED_MORE_DATA;
        }
        
        if (soi != 0xFFD8) {
            strcpy(state->error_message, "Invalid JPEG format: missing SOI marker");
            state->parsing_state = 4; // ERROR
            state->last_error_code = JPEG_STREAM_ERROR_FORMAT;
            return JPEG_STREAM_ERROR_FORMAT;
        }
        
        state->soi_found = 1;
        state->last_scan_end_pos = 2; // After SOI
    }
    
    // Parse markers
    while (state->parse_position < state->input_length) {
        uint8_t marker = next_marker_stream(state);
        
        if (state->need_more_data) {
            return JPEG_STREAM_NEED_MORE_DATA;
        }
        
        if (marker == M_SOS) {
            // Found start of scan
            int scan_end_pos = find_scan_end_stream(state);
            
            if (scan_end_pos == -1) {
                if (state->need_more_data) {
                    return JPEG_STREAM_NEED_MORE_DATA;
                } else {
                    strcpy(state->error_message, "Error finding scan end");
                    state->parsing_state = 4; // ERROR
                    state->last_error_code = state->last_error_code;
                    return state->last_error_code;
                }
            }
            
            state->scan_count++;
            state->last_scan_end_pos = scan_end_pos;
            state->parse_position = scan_end_pos;
            
            return JPEG_STREAM_SCAN_COMPLETE;
        }
        else if (marker == M_EOI) {
            // End of image
            state->parsing_state = 3; // COMPLETE
            return JPEG_STREAM_COMPLETE;
        }
        else {
            // Skip other markers
            if (!skip_marker_stream(state)) {
                if (state->need_more_data) {
                    return JPEG_STREAM_NEED_MORE_DATA;
                } else {
                    strcpy(state->error_message, "Error skipping marker");
                    state->parsing_state = 4; // ERROR
                    state->last_error_code = state->last_error_code;
                    return state->last_error_code;
                }
            }
        }
    }
    
    state->need_more_data = 1;
    return JPEG_STREAM_NEED_MORE_DATA;
}
```

#### Task 2.3: Implement Output Generation

```c
static int generate_complete_jpeg_output(jpeg_stream_state_t* state, 
                                    uint8_t** jpeg_data, 
                                    size_t* jpeg_size) {
    size_t scan_data_size = state->last_scan_end_pos;
    
    // Ensure output buffer capacity (scan data + EOI marker)
    int result = ensure_output_capacity(state, scan_data_size + 2);
    if (result != JPEG_STREAM_SUCCESS) {
        state->parsing_state = 4; // ERROR
        state->last_error_code = result;
        return result;
    }
    
    // Copy scan data
    memcpy(state->output_buffer, 
           state->input_buffer, 
           scan_data_size);
    
    // Add EOI marker (0xFFD9)
    state->output_buffer[scan_data_size] = 0xFF;
    state->output_buffer[scan_data_size + 1] = 0xD9;
    
    // Set output parameters
    *jpeg_data = state->output_buffer;
    *jpeg_size = scan_data_size + 2;
    
    // Reset state for next scan
    state->parsing_state = 2; // PARSING
    state->need_more_data = 0;
    
    return state->scan_count; // Return scan level
}
```

### Phase 3: Cleanup and Integration (2-3 days)

#### Task 3.1: Implement cleanup_jpeg_stream()

```c
void cleanup_jpeg_stream() {
    cleanup_stream_state(&g_stream_state);
}
```

#### Task 3.2: Update Build Configuration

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

### Phase 4: JavaScript Integration (2-3 days)

#### Task 4.1: Create Streaming API Wrapper

```javascript
class JPEGStreamProcessor {
    constructor() {
        this.initialized = false;
        this.module = null;
    }
    
    async init() {
        if (typeof Module === 'undefined') {
            throw new Error('Emscripten Module not loaded');
        }
        
        this.module = await Module;
        
        const result = this.module._init_jpeg_stream();
        if (result !== 0) {
            throw new Error(`Failed to initialize JPEG stream: ${result}`);
        }
        
        this.initialized = true;
    }
    
    processChunk(chunk) {
        if (!this.initialized) {
            throw new Error('JPEG stream not initialized');
        }
        
        if (!(chunk instanceof Uint8Array)) {
            throw new Error('Chunk must be a Uint8Array');
        }
        
        // Allocate WASM memory for input chunk
        const chunkPtr = this.module._malloc(chunk.length);
        if (chunkPtr === 0) {
            throw new Error('Failed to allocate memory for chunk');
        }
        
        try {
            // Copy chunk data to WASM memory
            this.module.HEAPU8.set(chunk, chunkPtr);
            
            // Allocate pointers for output parameters
            const jpegDataPtr = this.module._malloc(4);
            const jpegSizePtr = this.module._malloc(4);
            
            if (jpegDataPtr === 0 || jpegSizePtr === 0) {
                throw new Error('Failed to allocate memory for output parameters');
            }
            
            try {
                // Call C function
                const result = this.module._process_jpeg_stream(
                    chunkPtr, chunk.length, jpegDataPtr, jpegSizePtr
                );
                
                // Handle different return codes
                if (result > 0) {
                    // Scan found - extract JPEG data
                    const jpegDataAddr = this.module.getValue(jpegDataPtr, '*');
                    const jpegSize = this.module.getValue(jpegSizePtr, '*');
                    
                    if (jpegDataAddr !== 0 && jpegSize > 0) {
                        // Create a copy of the JPEG data
                        const jpegData = new Uint8Array(jpegSize);
                        jpegData.set(this.module.HEAPU8.subarray(jpegDataAddr, jpegDataAddr + jpegSize));
                        
                        return {
                            scanLevel: result,
                            jpegData: jpegData,
                            complete: false,
                            needMoreData: false
                        };
                    }
                }
                else if (result === 0) {
                    // Need more data
                    return {
                        scanLevel: 0,
                        jpegData: null,
                        complete: false,
                        needMoreData: true
                    };
                }
                else if (result === 3) {
                    // JPEG_STREAM_COMPLETE
                    return {
                        scanLevel: 0,
                        jpegData: null,
                        complete: true,
                        needMoreData: false
                    };
                }
                else {
                    // Error occurred
                    throw new Error(`JPEG stream processing error: ${result}`);
                }
            }
            finally {
                // Clean up output parameter memory
                if (jpegDataPtr !== 0) this.module._free(jpegDataPtr);
                if (jpegSizePtr !== 0) this.module._free(jpegSizePtr);
            }
        }
        finally {
            // Clean up chunk memory
            if (chunkPtr !== 0) this.module._free(chunkPtr);
        }
    }
    
    cleanup() {
        if (this.initialized && this.module) {
            this.module._cleanup_jpeg_stream();
            this.initialized = false;
        }
    }
}

// Usage example for streaming progressive JPEG
async function processProgressiveJPEG(url, onScanCallback) {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
    }
    
    const reader = response.body.getReader();
    const processor = new JPEGStreamProcessor();
    
    await processor.init();
    
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            
            const result = processor.processChunk(value);
            
            if (result.jpegData) {
                // Call callback with scan data
                await onScanCallback(result.jpegData, result.scanLevel);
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

### Phase 5: Testing and Validation (3-4 days)

#### Task 5.1: Unit Testing Framework

```c
// Test framework structure
#include <assert.h>
#include <stdio.h>
#include <string.h>

// Test functions
int test_buffer_expansion() {
    jpeg_stream_state_t state = {0};
    
    // Test initial allocation
    assert(ensure_input_capacity(&state, 1024) == JPEG_STREAM_SUCCESS);
    assert(state.input_capacity >= 1024);
    assert(state.input_buffer != NULL);
    
    // Test expansion
    assert(ensure_input_capacity(&state, 128 * 1024) == JPEG_STREAM_SUCCESS);
    assert(state.input_capacity >= 128 * 1024);
    
    cleanup_stream_state(&state);
    printf("✓ Buffer expansion test passed\n");
    return 0;
}

int test_streaming_workflow() {
    // Initialize streaming
    assert(init_jpeg_stream() == JPEG_STREAM_SUCCESS);
    
    // Test with sample progressive JPEG data
    uint8_t sample_data[] = {
        0xFF, 0xD8, // SOI
        0xFF, 0xE0, 0x00, 0x10, // APP0
        0xFF, 0xDA, 0x00, 0x08, // First SOS
        // ... scan data ...
        0xFF, 0xDA, 0x00, 0x08, // Second SOS
        // ... scan data ...
        0xFF, 0xD9  // EOI
    };
    
    uint8_t* jpeg_data;
    size_t jpeg_size;
    
    // Process data in chunks
    for (size_t i = 0; i < sizeof(sample_data); i += 1024) {
        size_t chunk_size = (i + 1024 > sizeof(sample_data)) ? 
                          sizeof(sample_data) - i : 1024;
        
        int result = process_jpeg_stream(
            sample_data + i, 
            chunk_size, 
            &jpeg_data, 
            &jpeg_size
        );
        
        if (result > 0) {
            printf("✓ Found scan level %d, size: %zu bytes\n", result, jpeg_size);
            assert(jpeg_data != NULL);
            assert(jpeg_size > 0);
        }
        else if (result == JPEG_STREAM_NEED_MORE_DATA) {
            continue; // Expected for incomplete data
        }
        else {
            printf("✗ Unexpected error: %d\n", result);
            return 1;
        }
    }
    
    cleanup_jpeg_stream();
    printf("✓ Streaming workflow test passed\n");
    return 0;
}
```

## Risk Assessment and Mitigation

### High-Risk Areas

1. **Memory Management in WASM**
   - **Risk**: Memory leaks causing browser crashes
   - **Mitigation**: Comprehensive testing with Chrome DevTools Memory tab
   - **Monitoring**: Implement memory usage tracking in debug builds

2. **State Machine Complexity**
   - **Risk**: State corruption leading to incorrect parsing
   - **Mitigation**: State machine validation and comprehensive unit tests
   - **Recovery**: Implement state reset and validation functions

3. **Performance Impact**
   - **Risk**: Streaming overhead affecting performance
   - **Mitigation**: Performance benchmarking and optimization
   - **Fallback**: File-based API remains available

### Medium-Risk Areas

1. **JPEG Format Edge Cases**
   - **Risk**: Malformed JPEGs causing crashes
   - **Mitigation**: Robust error handling and input validation
   - **Testing**: Extensive test corpus of edge cases

2. **Browser Compatibility**
   - **Risk**: WASM compatibility issues
   - **Mitigation**: Cross-browser testing (Chrome, Firefox, Safari, Edge)
   - **Fallback**: Graceful degradation for unsupported browsers

## Implementation Timeline

### Phase 1: Foundation (3-4 days)
- **Day 1-2**: Refactor parsing functions and implement context-aware versions
- **Day 3-4**: Implement enhanced streaming state management and buffer functions

### Phase 2: Core Functions (4-5 days)
- **Day 1-2**: Implement `init_jpeg_stream()` and `cleanup_jpeg_stream()`
- **Day 3-4**: Implement `process_jpeg_stream()` core logic
- **Day 5**: Implement incremental data parsing and scan detection

### Phase 3: Output Generation (2-3 days)
- **Day 1-2**: Implement complete JPEG generation and output
- **Day 3**: Implement error handling and edge cases

### Phase 4: Integration (2-3 days)
- **Day 1**: Update build configuration and exports
- **Day 2-3**: Create JavaScript integration and examples

### Phase 5: Testing (3-4 days)
- **Day 1-2**: Unit and integration testing
- **Day 3-4**: Performance testing and optimization

**Total Estimated Time**: 14-19 days

## Success Criteria

### Functional Requirements ✅
- [ ] All three streaming API functions implemented and working
- [ ] Backward compatibility with existing `process_jpg()` maintained
- [ ] Proper handling of progressive JPEGs with multiple scans
- [ ] Robust error handling for malformed data

### Performance Requirements ✅
- [ ] Memory usage stays within reasonable bounds (< 50MB for typical images)
- [ ] Processing speed comparable to file-based API (within 20%)
- [ ] No memory leaks in extended usage scenarios

### Quality Requirements ✅
- [ ] Comprehensive test coverage (> 90%)
- [ ] Clear documentation and examples
- [ ] Cross-browser compatibility
- [ ] Production-ready error handling

## Next Steps

1. **Review and Approve**: Review this comprehensive implementation plan
2. **Environment Setup**: Prepare development environment with test framework
3. **Begin Phase 1**: Start with foundation refactoring work
4. **Regular Reviews**: Conduct code reviews after each phase
5. **Integration Testing**: Test with real progressive JPEG samples
6. **Documentation**: Create comprehensive API documentation
7. **Deployment**: Prepare for production deployment

This implementation plan provides detailed technical guidance for implementing streaming JPEG API while maintaining robustness and reliability of existing codebase.