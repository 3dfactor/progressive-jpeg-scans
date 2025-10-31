# Comprehensive Streaming JPEG Progressive Scan Processing Implementation Plan

## Executive Summary

This plan provides detailed technical implementation guidance for adding streaming API functionality to the existing JPEG progressive scan processor. The implementation will introduce three new functions while maintaining full backward compatibility with the existing `process_jpg()` function.

## Current State Assessment

### Existing Codebase Analysis
- **Solid Foundation**: Robust JPEG marker parsing with `read_one()`, `read_two()`, `next_marker()`, `skip_marker()`, `skip_SOS()`
- **Streaming Structure**: Basic `jpeg_stream_state_t` already defined
- **WebAssembly Ready**: Working Emscripten build system
- **Global Variables**: Current limitation - uses global `jpg_buff`, `size`, `cur_pos`

### BD Task Dependencies
- **Epic**: pjpg-scans-1 (Implement stream-jpeg-processing)
- **Sequential Tasks**: pjpg-scans-2 through pjpg-scans-12
- **Critical Path**: Foundation → Core Functions → Scan Detection → Integration → Testing

## Technical Implementation Strategy

### 1. Architecture Overview

```
┌─────────────────┐    ┌──────────────────┐    ┌─────────────────┐
│   JavaScript    │───▶│   Streaming API   │───▶│  JPEG Parser    │
│   Interface     │    │   (New C Code)   │    │  (Refactored)   │
└─────────────────┘    └──────────────────┘    └─────────────────┘
                              │                        │
                              ▼                        ▼
                       ┌──────────────────┐    ┌─────────────────┐
                       │  State Manager  │    │  File API       │
                       │  (New)          │    │  (Unchanged)    │
                       └──────────────────┘    └─────────────────┘
```

### 2. Dual-API Design Pattern

**Key Principle**: Complete isolation between streaming and file-based APIs

```c
// Existing API (preserved exactly)
uint8_t process_jpg();

// New Streaming API
int init_jpeg_stream();
int process_jpeg_stream(uint8_t* data, size_t data_size, uint8_t** jpeg_data, size_t* jpeg_size);
void cleanup_jpeg_stream();
```

### 3. Context-Based Parsing Strategy

**Problem**: Global variables cause conflicts between APIs
**Solution**: Context-based parsing with function pointers

```c
typedef struct {
    uint8_t* buffer;
    size_t buffer_size;
    size_t buffer_pos;
    int error_code;
} parse_context_t;

// Function pointer types for context-aware parsing
typedef uint8_t (*read_byte_func_t)(parse_context_t* ctx);
typedef uint16_t (*read_word_func_t)(parse_context_t* ctx);
typedef uint8_t (*next_marker_func_t)(parse_context_t* ctx);
```

## Phase-by-Phase Implementation Details

### Phase 1: Foundation Refactoring (Task pjpg-scans-2)

#### 1.1 Extract Context-Aware Parsing Functions

**Implementation Details**:

```c
// New context-aware versions (non-terminating on error)
static uint16_t read_two_context(parse_context_t* ctx) {
    if ((ctx->buffer_pos + 1) >= ctx->buffer_size) {
        ctx->error_code = JPEG_ERROR_NEED_MORE_DATA;
        return 0xFFFF; // Error indicator
    }
    uint16_t value = ctx->buffer[ctx->buffer_pos++] << 8;
    value += ctx->buffer[ctx->buffer_pos++];
    return value;
}

static uint8_t read_one_context(parse_context_t* ctx) {
    if (ctx->buffer_pos >= ctx->buffer_size) {
        ctx->error_code = JPEG_ERROR_NEED_MORE_DATA;
        return 0xFF; // Error indicator
    }
    return ctx->buffer[ctx->buffer_pos++];
}

static uint8_t next_marker_context(parse_context_t* ctx) {
    uint8_t c;
    
    // Find 0xFF byte with error handling
    do {
        c = read_one_context(ctx);
        if (ctx->error_code != JPEG_SUCCESS) return 0xFF;
        if (c == 0xFF) break;
    } while (1);
    
    // Skip duplicate FF bytes
    do {
        c = read_one_context(ctx);
        if (ctx->error_code != JPEG_SUCCESS) return 0xFF;
        if (c != 0xFF) break;
    } while (1);
    
    return c;
}

// Streaming-specific skip functions
static int skip_marker_context(parse_context_t* ctx) {
    uint16_t length = read_two_context(ctx);
    if (ctx->error_code != JPEG_SUCCESS) return 0;
    
    if (length < 2) {
        ctx->error_code = JPEG_ERROR_INVALID_MARKER;
        return 0;
    }
    length -= 2;
    
    if (ctx->buffer_pos + length > ctx->buffer_size) {
        ctx->error_code = JPEG_ERROR_NEED_MORE_DATA;
        return 0;
    }
    
    ctx->buffer_pos += length;
    return 1; // Success
}

static int find_scan_end_context(parse_context_t* ctx) {
    size_t start_pos = ctx->buffer_pos;
    
    // Skip SOS header
    uint16_t sos_length = read_two_context(ctx);
    if (ctx->error_code != JPEG_SUCCESS) return -1;
    
    if (ctx->buffer_pos + sos_length - 2 > ctx->buffer_size) {
        ctx->buffer_pos = start_pos;
        ctx->error_code = JPEG_ERROR_NEED_MORE_DATA;
        return -1;
    }
    
    ctx->buffer_pos += sos_length - 2;
    
    // Parse scan data until next marker
    while (ctx->buffer_pos < ctx->buffer_size) {
        uint8_t c = read_one_context(ctx);
        if (ctx->error_code != JPEG_SUCCESS) break;
        
        if (c == 0xFF) {
            uint8_t next_byte = read_one_context(ctx);
            if (ctx->error_code != JPEG_SUCCESS) break;
            
            if (next_byte == 0x00) {
                continue; // Escaped FF
            }
            else if (next_byte >= 0xD0 && next_byte <= 0xD7) {
                continue; // Restart marker
            }
            else {
                // Found next marker - end of scan
                ctx->buffer_pos -= 2; // Rollback
                return ctx->buffer_pos;
            }
        }
    }
    
    // Incomplete scan
    ctx->buffer_pos = start_pos;
    ctx->error_code = JPEG_ERROR_NEED_MORE_DATA;
    return -1;
}
```

#### 1.2 Enhanced Streaming State Structure

```c
// Enhanced state structure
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

// State constants
#define JPEG_STATE_INIT        0
#define JPEG_STATE_PARSING     1
#define JPEG_STATE_SCAN_FOUND  2
#define JPEG_STATE_COMPLETE    3
#define JPEG_STATE_ERROR       4

// Error codes
#define JPEG_SUCCESS                0
#define JPEG_ERROR_NEED_MORE_DATA   1
#define JPEG_ERROR_INVALID_PARAM    -1
#define JPEG_ERROR_MEMORY           -2
#define JPEG_ERROR_INVALID_FORMAT   -3
#define JPEG_ERROR_BUFFER_OVERFLOW  -4
#define JPEG_ERROR_INVALID_MARKER   -5
```

#### 1.3 Memory Management Implementation

```c
// Buffer management constants
#define INITIAL_BUFFER_SIZE    (64 * 1024)    // 64KB
#define MAX_BUFFER_SIZE        (50 * 1024 * 1024) // 50MB
#define BUFFER_GROWTH_FACTOR   2

// Buffer management functions
static int ensure_input_capacity(jpeg_stream_state_t* state, size_t required) {
    if (required <= state->input_capacity) {
        return JPEG_SUCCESS;
    }
    
    size_t new_capacity = state->input_capacity * BUFFER_GROWTH_FACTOR;
    while (new_capacity < required && new_capacity < MAX_BUFFER_SIZE) {
        new_capacity *= BUFFER_GROWTH_FACTOR;
    }
    
    if (new_capacity > MAX_BUFFER_SIZE) {
        snprintf(state->error_message, sizeof(state->error_message),
                "Input buffer would exceed maximum size of %d bytes", MAX_BUFFER_SIZE);
        return JPEG_ERROR_BUFFER_OVERFLOW;
    }
    
    uint8_t* new_buffer = realloc(state->input_buffer, new_capacity);
    if (!new_buffer) {
        strcpy(state->error_message, "Failed to allocate input buffer memory");
        return JPEG_ERROR_MEMORY;
    }
    
    state->input_buffer = new_buffer;
    state->input_capacity = new_capacity;
    return JPEG_SUCCESS;
}

static int ensure_output_capacity(jpeg_stream_state_t* state, size_t required) {
    if (required <= state->output_capacity) {
        return JPEG_SUCCESS;
    }
    
    size_t new_capacity = state->output_capacity * BUFFER_GROWTH_FACTOR;
    while (new_capacity < required && new_capacity < MAX_BUFFER_SIZE) {
        new_capacity *= BUFFER_GROWTH_FACTOR;
    }
    
    if (new_capacity > MAX_BUFFER_SIZE) {
        snprintf(state->error_message, sizeof(state->error_message),
                "Output buffer would exceed maximum size of %d bytes", MAX_BUFFER_SIZE);
        return JPEG_ERROR_BUFFER_OVERFLOW;
    }
    
    uint8_t* new_buffer = realloc(state->output_buffer, new_capacity);
    if (!new_buffer) {
        strcpy(state->error_message, "Failed to allocate output buffer memory");
        return JPEG_ERROR_MEMORY;
    }
    
    state->output_buffer = new_buffer;
    state->output_capacity = new_capacity;
    return JPEG_SUCCESS;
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
    state->parsing_state = JPEG_STATE_INIT;
    state->soi_found = 0;
    state->need_more_data = 0;
    state->last_error_code = JPEG_SUCCESS;
    state->error_message[0] = '\0';
}
```

### Phase 2: Core Streaming Functions (Tasks pjpg-scans-3, pjpg-scans-4, pjpg-scans-5)

#### 2.1 init_jpeg_stream() Implementation

```c
// Global streaming state (isolated from file-based globals)
static jpeg_stream_state_t g_stream_state = {0};

int init_jpeg_stream() {
    // Clean up any existing session
    if (g_stream_state.parsing_state != JPEG_STATE_INIT) {
        cleanup_stream_state(&g_stream_state);
    }
    
    // Initialize input buffer
    g_stream_state.input_capacity = INITIAL_BUFFER_SIZE;
    g_stream_state.input_buffer = malloc(INITIAL_BUFFER_SIZE);
    if (!g_stream_state.input_buffer) {
        strcpy(g_stream_state.error_message, "Failed to allocate initial input buffer");
        g_stream_state.parsing_state = JPEG_STATE_ERROR;
        return JPEG_ERROR_MEMORY;
    }
    
    // Initialize output buffer
    g_stream_state.output_capacity = INITIAL_BUFFER_SIZE;
    g_stream_state.output_buffer = malloc(INITIAL_BUFFER_SIZE);
    if (!g_stream_state.output_buffer) {
        free(g_stream_state.input_buffer);
        g_stream_state.input_buffer = NULL;
        strcpy(g_stream_state.error_message, "Failed to allocate initial output buffer");
        g_stream_state.parsing_state = JPEG_STATE_ERROR;
        return JPEG_ERROR_MEMORY;
    }
    
    // Reset all state variables
    g_stream_state.input_length = 0;
    g_stream_state.parse_position = 0;
    g_stream_state.scan_count = 0;
    g_stream_state.last_scan_end_pos = 0;
    g_stream_state.parsing_state = JPEG_STATE_INIT;
    g_stream_state.soi_found = 0;
    g_stream_state.need_more_data = 0;
    g_stream_state.last_error_code = JPEG_SUCCESS;
    g_stream_state.error_message[0] = '\0';
    
    return JPEG_SUCCESS;
}
```

#### 2.2 process_jpeg_stream() Core Implementation

```c
int process_jpeg_stream(uint8_t* data, size_t data_size, uint8_t** jpeg_data, size_t* jpeg_size) {
    // Input validation
    if (!data || !jpeg_data || !jpeg_size) {
        strcpy(g_stream_state.error_message, "Invalid parameters: null pointers");
        g_stream_state.last_error_code = JPEG_ERROR_INVALID_PARAM;
        return JPEG_ERROR_INVALID_PARAM;
    }
    
    if (data_size == 0) {
        strcpy(g_stream_state.error_message, "Invalid parameters: zero data size");
        g_stream_state.last_error_code = JPEG_ERROR_INVALID_PARAM;
        return JPEG_ERROR_INVALID_PARAM;
    }
    
    if (g_stream_state.parsing_state == JPEG_STATE_ERROR) {
        return g_stream_state.last_error_code;
    }
    
    if (g_stream_state.parsing_state == JPEG_STATE_INIT) {
        g_stream_state.parsing_state = JPEG_STATE_PARSING;
    }
    
    // Append new data to input buffer
    int result = ensure_input_capacity(&g_stream_state, 
                                      g_stream_state.input_length + data_size);
    if (result != JPEG_SUCCESS) {
        g_stream_state.parsing_state = JPEG_STATE_ERROR;
        g_stream_state.last_error_code = result;
        return result;
    }
    
    memcpy(g_stream_state.input_buffer + g_stream_state.input_length, 
           data, data_size);
    g_stream_state.input_length += data_size;
    
    // Parse available data
    result = parse_incremental_jpeg_data(&g_stream_state);
    
    // Generate output if scan found
    if (result == JPEG_STATE_SCAN_FOUND) {
        return generate_complete_jpeg_output(&g_stream_state, jpeg_data, jpeg_size);
    }
    
    return result;
}

static int parse_incremental_jpeg_data(jpeg_stream_state_t* state) {
    parse_context_t ctx = {
        .buffer = state->input_buffer,
        .buffer_size = state->input_length,
        .buffer_pos = state->parse_position,
        .error_code = JPEG_SUCCESS
    };
    
    // Look for SOI if not found yet
    if (!state->soi_found) {
        if (ctx.buffer_pos + 1 >= ctx.buffer_size) {
            state->need_more_data = 1;
            return JPEG_ERROR_NEED_MORE_DATA;
        }
        
        uint16_t soi = read_two_context(&ctx);
        if (ctx.error_code != JPEG_SUCCESS) {
            strcpy(state->error_message, "Incomplete SOI marker");
            return JPEG_ERROR_NEED_MORE_DATA;
        }
        
        if (soi != 0xFFD8) {
            strcpy(state->error_message, "Invalid JPEG format: missing SOI marker");
            state->parsing_state = JPEG_STATE_ERROR;
            state->last_error_code = JPEG_ERROR_INVALID_FORMAT;
            return JPEG_ERROR_INVALID_FORMAT;
        }
        
        state->soi_found = 1;
        state->last_scan_end_pos = 2; // After SOI
    }
    
    // Parse markers
    while (ctx.buffer_pos < ctx.buffer_size) {
        uint8_t marker = next_marker_context(&ctx);
        
        if (ctx.error_code == JPEG_ERROR_NEED_MORE_DATA) {
            state->parse_position = ctx.buffer_pos;
            state->need_more_data = 1;
            return JPEG_ERROR_NEED_MORE_DATA;
        }
        
        if (ctx.error_code != JPEG_SUCCESS) {
            strcpy(state->error_message, "Error parsing JPEG markers");
            state->parsing_state = JPEG_STATE_ERROR;
            state->last_error_code = ctx.error_code;
            return ctx.error_code;
        }
        
        if (marker == M_SOS) {
            // Found start of scan
            int scan_end_pos = find_scan_end_context(&ctx);
            
            if (scan_end_pos == -1) {
                if (ctx.error_code == JPEG_ERROR_NEED_MORE_DATA) {
                    state->parse_position = ctx.buffer_pos;
                    state->need_more_data = 1;
                    return JPEG_ERROR_NEED_MORE_DATA;
                }
                else {
                    strcpy(state->error_message, "Error finding scan end");
                    state->parsing_state = JPEG_STATE_ERROR;
                    state->last_error_code = ctx.error_code;
                    return ctx.error_code;
                }
            }
            
            state->scan_count++;
            state->last_scan_end_pos = scan_end_pos;
            state->parse_position = scan_end_pos;
            state->parsing_state = JPEG_STATE_SCAN_FOUND;
            
            return JPEG_STATE_SCAN_FOUND;
        }
        else if (marker == M_EOI) {
            // End of image
            state->parse_position = ctx.buffer_pos;
            state->parsing_state = JPEG_STATE_COMPLETE;
            return JPEG_STATE_COMPLETE;
        }
        else {
            // Skip other markers
            if (!skip_marker_context(&ctx)) {
                if (ctx.error_code == JPEG_ERROR_NEED_MORE_DATA) {
                    state->parse_position = ctx.buffer_pos;
                    state->need_more_data = 1;
                    return JPEG_ERROR_NEED_MORE_DATA;
                }
                else {
                    strcpy(state->error_message, "Error skipping marker");
                    state->parsing_state = JPEG_STATE_ERROR;
                    state->last_error_code = ctx.error_code;
                    return ctx.error_code;
                }
            }
        }
    }
    
    state->parse_position = ctx.buffer_pos;
    state->need_more_data = 1;
    return JPEG_ERROR_NEED_MORE_DATA;
}
```

#### 2.3 Output Generation Implementation

```c
static int generate_complete_jpeg_output(jpeg_stream_state_t* state, 
                                        uint8_t** jpeg_data, 
                                        size_t* jpeg_size) {
    size_t scan_data_size = state->last_scan_end_pos;
    
    // Ensure output buffer capacity (scan data + EOI marker)
    int result = ensure_output_capacity(state, scan_data_size + 2);
    if (result != JPEG_SUCCESS) {
        state->parsing_state = JPEG_STATE_ERROR;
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
    state->parsing_state = JPEG_STATE_PARSING;
    state->need_more_data = 0;
    
    return state->scan_count; // Return scan level
}
```

### Phase 3: Cleanup and Integration (Tasks pjpg-scans-6, pjpg-scans-7, pjpg-scans-8)

#### 3.1 cleanup_jpeg_stream() Implementation

```c
void cleanup_jpeg_stream() {
    cleanup_stream_state(&g_stream_state);
}
```

#### 3.2 Build Configuration Updates

**Updated build scripts**:

```bash
# build_jsk_web.sh
#!/bin/bash

emcc jsk_web.c -o image_web.js \
  -s EXPORTED_FUNCTIONS='["_process_jpg","_init_jpeg_stream","_process_jpeg_stream","_cleanup_jpeg_stream"]' \
  -s EXPORTED_RUNTIME_METHODS='ccall,cwrap' \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s MALLOC=emmalloc \
  -s FREE=emfree

# build_jsk_web_debug.sh  
#!/bin/bash

emcc jsk_web.c -g -o image_web.js \
  -s EXPORTED_FUNCTIONS='["_process_jpg","_init_jpeg_stream","_process_jpeg_stream","_cleanup_jpeg_stream"]' \
  -s EXPORTED_RUNTIME_METHODS='ccall,cwrap' \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s MALLOC=emmalloc \
  -s FREE=emfree \
  -s ASSERTIONS=1 \
  -s SAFE_HEAP=1
```

**Updated package.json**:

```json
{
  "scripts": {
    "build-wasm": "emcc jsk_web.c -o image_web.js -s EXPORTED_FUNCTIONS='[\\\"_process_jpg\\\",\\\"_init_jpeg_stream\\\",\\\"_process_jpeg_stream\\\",\\\"_cleanup_jpeg_stream\\\"]' -s EXPORTED_RUNTIME_METHODS='ccall,cwrap' -s ALLOW_MEMORY_GROWTH=1 -s MALLOC=emmalloc -s FREE=emfree",
    "build-wasm-debug": "emcc jsk_web.c -g -o image_web.js -s EXPORTED_FUNCTIONS='[\\\"_process_jpg\\\",\\\"_init_jpeg_stream\\\",\\\"_process_jpeg_stream\\\",\\\"_cleanup_jpeg_stream\\\"]' -s EXPORTED_RUNTIME_METHODS='ccall,cwrap' -s ALLOW_MEMORY_GROWTH=1 -s MALLOC=emmalloc -s FREE=emfree -s ASSERTIONS=1 -s SAFE_HEAP=1",
    "serve": "bun serve.js"
  }
}
```

### Phase 4: JavaScript Integration (Tasks pjpg-scans-9, pjpg-scans-10, pjpg-scans-11, pjpg-scans-12)

#### 4.1 JavaScript Streaming API Wrapper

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

// Example usage
processProgressiveJPEG('image.jpg', async (jpegData, scanLevel) => {
    console.log(`Received scan level ${scanLevel}, size: ${jpegData.length} bytes`);
    
    // Create blob and display image
    const blob = new Blob([jpegData], { type: 'image/jpeg' });
    const url = URL.createObjectURL(blob);
    
    // Update image element or handle as needed
    const img = document.createElement('img');
    img.src = url;
    document.body.appendChild(img);
    
    // Clean up blob URL after image loads
    img.onload = () => URL.revokeObjectURL(url);
}).catch(console.error);
```

## Testing Strategy

### Unit Testing Framework

```c
// Test framework structure
#include <assert.h>
#include <stdio.h>
#include <string.h>

// Test data samples
static uint8_t progressive_jpeg_sample[] = {
    0xFF, 0xD8, // SOI
    0xFF, 0xE0, 0x00, 0x10, // APP0
    0xFF, 0xDA, 0x00, 0x08, // First SOS
    // ... scan data ...
    0xFF, 0xDA, 0x00, 0x08, // Second SOS
    // ... scan data ...
    0xFF, 0xD9  // EOI
};

// Test functions
int test_buffer_expansion() {
    jpeg_stream_state_t state = {0};
    
    // Test initial allocation
    assert(ensure_input_capacity(&state, 1024) == JPEG_SUCCESS);
    assert(state.input_capacity >= 1024);
    assert(state.input_buffer != NULL);
    
    // Test expansion
    assert(ensure_input_capacity(&state, 128 * 1024) == JPEG_SUCCESS);
    assert(state.input_capacity >= 128 * 1024);
    
    cleanup_stream_state(&state);
    printf("✓ Buffer expansion test passed\n");
    return 0;
}

int test_marker_parsing() {
    parse_context_t ctx = {
        .buffer = progressive_jpeg_sample,
        .buffer_size = sizeof(progressive_jpeg_sample),
        .buffer_pos = 0,
        .error_code = JPEG_SUCCESS
    };
    
    // Test SOI detection
    uint16_t soi = read_two_context(&ctx);
    assert(soi == 0xFFD8);
    assert(ctx.error_code == JPEG_SUCCESS);
    
    // Test marker detection
    uint8_t marker = next_marker_context(&ctx);
    assert(marker == 0xE0); // APP0
    assert(ctx.error_code == JPEG_SUCCESS);
    
    printf("✓ Marker parsing test passed\n");
    return 0;
}

int test_streaming_workflow() {
    // Initialize streaming
    assert(init_jpeg_stream() == JPEG_SUCCESS);
    
    // Process data in chunks
    size_t chunk_size = 1024;
    uint8_t* jpeg_data;
    size_t jpeg_size;
    
    for (size_t i = 0; i < sizeof(progressive_jpeg_sample); i += chunk_size) {
        size_t current_chunk = (i + chunk_size > sizeof(progressive_jpeg_sample)) ? 
                               sizeof(progressive_jpeg_sample) - i : chunk_size;
        
        int result = process_jpeg_stream(
            progressive_jpeg_sample + i, 
            current_chunk, 
            &jpeg_data, 
            &jpeg_size
        );
        
        if (result > 0) {
            printf("✓ Found scan level %d, size: %zu bytes\n", result, jpeg_size);
            assert(jpeg_data != NULL);
            assert(jpeg_size > 0);
        }
        else if (result == JPEG_ERROR_NEED_MORE_DATA) {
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

// Test runner
int run_all_tests() {
    printf("Running JPEG streaming API tests...\n");
    
    int failed = 0;
    
    failed += test_buffer_expansion();
    failed += test_marker_parsing();
    failed += test_streaming_workflow();
    
    if (failed == 0) {
        printf("✓ All tests passed!\n");
        return 0;
    } else {
        printf("✗ %d tests failed\n", failed);
        return 1;
    }
}
```

### Integration Testing

```javascript
// JavaScript integration tests
describe('JPEGStreamProcessor', () => {
    let processor;
    
    beforeEach(async () => {
        processor = new JPEGStreamProcessor();
        await processor.init();
    });
    
    afterEach(() => {
        processor.cleanup();
    });
    
    test('should initialize successfully', async () => {
        expect(processor.initialized).toBe(true);
    });
    
    test('should process progressive JPEG chunks', async () => {
        // Mock progressive JPEG data
        const chunks = [
            new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0]), // SOI + APP0 start
            new Uint8Array([0x00, 0x10, 0xFF, 0xDA]), // APP0 end + SOS start
            new Uint8Array([0x00, 0x08, 0x01, 0x02]), // SOS header + scan data
            new Uint8Array([0xFF, 0xD9]) // EOI
        ];
        
        let scanCount = 0;
        
        for (const chunk of chunks) {
            const result = processor.processChunk(chunk);
            
            if (result.jpegData) {
                scanCount++;
                expect(result.jpegData).toBeInstanceOf(Uint8Array);
                expect(result.jpegData.length).toBeGreaterThan(0);
                expect(result.scanLevel).toBeGreaterThan(0);
            }
        }
        
        expect(scanCount).toBeGreaterThan(0);
    });
    
    test('should handle invalid parameters', () => {
        expect(() => processor.processChunk(null)).toThrow();
        expect(() => processor.processChunk(new Uint8Array(0))).toThrow();
        expect(() => processor.processChunk([1, 2, 3])).toThrow(); // Not Uint8Array
    });
});
```

### Performance Testing

```c
// Performance benchmark
void benchmark_streaming_performance() {
    const size_t test_file_size = 10 * 1024 * 1024; // 10MB
    const size_t chunk_sizes[] = {1024, 4096, 16384, 65536}; // 1KB to 64KB
    const int num_chunk_sizes = sizeof(chunk_sizes) / sizeof(chunk_sizes[0]);
    
    printf("Streaming Performance Benchmark\n");
    printf("================================\n");
    
    for (int i = 0; i < num_chunk_sizes; i++) {
        size_t chunk_size = chunk_sizes[i];
        
        clock_t start = clock();
        
        // Initialize streaming
        assert(init_jpeg_stream() == JPEG_SUCCESS);
        
        // Process data in chunks
        size_t total_processed = 0;
        for (size_t offset = 0; offset < test_file_size; offset += chunk_size) {
            size_t current_chunk = (offset + chunk_size > test_file_size) ? 
                                   test_file_size - offset : chunk_size;
            
            uint8_t* jpeg_data;
            size_t jpeg_size;
            int result = process_jpeg_stream(
                test_data + offset, 
                current_chunk, 
                &jpeg_data, 
                &jpeg_size
            );
            
            if (result > 0) {
                total_processed += jpeg_size;
            }
        }
        
        cleanup_jpeg_stream();
        
        clock_t end = clock();
        double time_spent = ((double)(end - start)) / CLOCKS_PER_SEC;
        double throughput = (test_file_size / (1024.0 * 1024.0)) / time_spent;
        
        printf("Chunk size: %6zu bytes, Time: %6.3f sec, Throughput: %6.2f MB/s\n",
               chunk_size, time_spent, throughput);
    }
}
```

## Error Handling Strategy

### Comprehensive Error Management

1. **Input Validation**: Validate all parameters before processing
2. **State Consistency**: Maintain valid state on all error conditions
3. **Resource Cleanup**: Ensure proper cleanup on errors
4. **Error Propagation**: Clear error codes and messages
5. **Recovery Mechanisms**: Allow recovery from non-fatal errors

### Error Code Hierarchy

```c
// Success codes
#define JPEG_SUCCESS                0
#define JPEG_SCAN_FOUND             1
#define JPEG_COMPLETE              2

// Information codes
#define JPEG_NEED_MORE_DATA        1

// Error codes (negative)
#define JPEG_ERROR_INVALID_PARAM   -1
#define JPEG_ERROR_MEMORY          -2
#define JPEG_ERROR_INVALID_FORMAT  -3
#define JPEG_ERROR_BUFFER_OVERFLOW -4
#define JPEG_ERROR_INVALID_MARKER  -5
#define JPEG_ERROR_STATE           -6
#define JPEG_ERROR_INTERNAL        -7
```

## Memory Management Strategy

### Memory Safety Principles

1. **RAII Pattern**: Acquire resources in initialization, release in cleanup
2. **Bounds Checking**: Always validate buffer boundaries
3. **Leak Prevention**: Track all allocations for cleanup
4. **Growth Limits**: Enforce maximum buffer sizes
5. **Defensive Programming**: Check allocation results

### Memory Usage Monitoring

```c
// Memory tracking for debugging
#ifdef DEBUG_MEMORY
static size_t total_allocated = 0;
static size_t peak_usage = 0;

static void* debug_malloc(size_t size) {
    void* ptr = malloc(size);
    if (ptr) {
        total_allocated += size;
        if (total_allocated > peak_usage) {
            peak_usage = total_allocated;
        }
        printf("Allocated %zu bytes, total: %zu, peak: %zu\n", 
               size, total_allocated, peak_usage);
    }
    return ptr;
}

static void debug_free(void* ptr, size_t size) {
    free(ptr);
    total_allocated -= size;
    printf("Freed %zu bytes, total: %zu\n", size, total_allocated);
}

#define MALLOC(size) debug_malloc(size)
#define FREE(ptr, size) debug_free(ptr, size)
#else
#define MALLOC(size) malloc(size)
#define FREE(ptr, size) free(ptr)
#endif
```

## Backward Compatibility Strategy

### Preservation Guarantees

1. **API Compatibility**: `process_jpg()` signature unchanged
2. **Behavioral Compatibility**: Same output files and behavior
3. **Build Compatibility**: Existing build scripts work unchanged
4. **Runtime Compatibility**: No interference between APIs

### Isolation Implementation

```c
// Separate contexts for different APIs
static parse_context_t file_context = {0};  // For process_jpg()
static jpeg_stream_state_t stream_context = {0}; // For streaming API

// Context switching macros
#define SWITCH_TO_FILE_CONTEXT() \
    current_context = &file_context; \
    current_buffer = &jpg_buff; \
    current_size = &size; \
    current_pos = &cur_pos

#define SWITCH_TO_STREAM_CONTEXT() \
    current_context = &stream_context.parse_ctx; \
    current_buffer = &stream_context.input_buffer; \
    current_size = &stream_context.input_length; \
    current_pos = &stream_context.parse_position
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

### Phase 1: Foundation (4 days)
- **Day 1-2**: Refactor parsing functions and implement context-aware versions
- **Day 3**: Implement enhanced streaming state management
- **Day 4**: Implement buffer management functions

### Phase 2: Core Functions (5 days)
- **Day 1-2**: Implement `init_jpeg_stream()` and `cleanup_jpeg_stream()`
- **Day 3-4**: Implement `process_jpeg_stream()` core logic
- **Day 5**: Implement incremental data parsing and scan detection

### Phase 3: Output Generation (3 days)
- **Day 1-2**: Implement complete JPEG generation
- **Day 3**: Implement error handling and edge cases

### Phase 4: Integration (3 days)
- **Day 1**: Update build configuration and exports
- **Day 2**: Create JavaScript integration and examples
- **Day 3**: Test backward compatibility

### Phase 5: Testing (4 days)
- **Day 1-2**: Unit and integration testing
- **Day 3**: Performance testing and optimization
- **Day 4**: Cross-browser testing and documentation

**Total Estimated Time**: 19 days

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

This implementation plan provides detailed technical guidance for implementing the streaming JPEG API while maintaining the robustness and reliability of the existing codebase. The plan addresses all practical considerations including memory management, error handling, backward compatibility, and comprehensive testing strategies.