# Simplified WebAssembly API Implementation Plan

## Overview

This plan details the implementation of a simplified, stateless WebAssembly API for progressive JPEG processing based on the specification in `/openspec/changes/refactor-streaming-for-multi-jpeg/specs/simplified-wasm-api/spec.md`. The new API will replace the complex streaming interface with a single `process_jpeg_data()` function that handles complete JPEG data processing in a self-contained manner.

## Current State Analysis

### Existing Codebase Structure

**Current jsk_web.c contains:**
- **Global variables**: `jpg_buff`, `size`, `cur_pos` (problematic for stateless design)
- **Streaming API**: `init_jpeg_stream()`, `process_jpeg_stream()`, `cleanup_jpeg_stream()`, `get_jpeg_data()`, `get_jpeg_data_size()`
- **Legacy file API**: `process_jpg()` (uses file I/O)
- **Context-aware parsing**: `jpeg_parse_context_t`, `read_two_context()`, `read_one_context()`, `next_marker_context()`, etc.
- **Streaming state**: `jpeg_stream_state_t` with persistent state management

### Key Issues to Address

1. **Global State Dependency**: Current parsing functions rely on global variables
2. **Streaming Complexity**: Multi-function streaming API with persistent state
3. **Memory Management**: External memory management requirements
4. **Error Handling**: Inconsistent error handling between functions

## Implementation Strategy

### 1. Function Removal Plan

#### Functions to Remove Completely:
```c
// Streaming API functions (lines 340-500)
int init_jpeg_stream(void);
int process_jpeg_stream(uint8_t *data, size_t data_size);
uint8_t *get_jpeg_data(void);
size_t get_jpeg_data_size(void);
void cleanup_jpeg_stream(void);

// Streaming state management (lines 89-160)
static int ensure_buffer_capacity(jpeg_stream_state_t *state, size_t required_size);
static int init_stream_state(jpeg_stream_state_t *state);
static void cleanup_stream_state(jpeg_stream_state_t *state);

// Global streaming state (line 74)
static jpeg_stream_state_t stream_state = {0};

// Legacy file API (lines 510-599)
uint8_t process_jpg(void);
void usage(FILE *fpMsg);

// Global variables (lines 49-51)
uint8_t *jpg_buff;
size_t size, cur_pos;
```

#### Functions to Keep and Adapt:
```c
// Context-aware parsing functions (lines 162-288) - KEEP as internal helpers
static int read_two_context(jpeg_parse_context_t *ctx, uint16_t *result);
static int read_one_context(jpeg_parse_context_t *ctx, uint8_t *result);
static int next_marker_context(jpeg_parse_context_t *ctx, uint8_t *result);
static int skip_marker_context(jpeg_parse_context_t *ctx);
static int skip_SOS_context(jpeg_parse_context_t *ctx);

// Legacy wrapper functions (lines 290-332) - REMOVE these are just wrappers
static uint16_t read_two(void);
static uint8_t read_one(void);
static uint8_t next_marker(void);
static void skip_marker(void);
static void skip_SOS(void);
```

### 2. New process_jpeg_data() Function Design

#### Function Signature:
```c
/**
 * Process complete JPEG data and extract highest complete scan level
 * 
 * @param data Pointer to JPEG data buffer
 * @param data_size Size of JPEG data in bytes
 * @param output_data Pointer to store output JPEG data pointer (allocated by function)
 * @param output_size Pointer to store output JPEG data size
 * 
 * @return int Scan level (0 if no complete scans, >0 for scan number, <0 for error)
 */
int process_jpeg_data(const uint8_t *data, size_t data_size, 
                     uint8_t **output_data, size_t *output_size);
```

#### Return Codes:
```c
// Success codes
#define JPEG_SUCCESS              0
#define JPEG_SCAN_FOUND          1    // Positive values indicate scan level

// Error codes (negative)
#define JPEG_ERROR_INVALID_PARAM -1   // Invalid parameters
#define JPEG_ERROR_INVALID_DATA  -2   // Invalid JPEG format
#define JPEG_ERROR_MEMORY        -3   // Memory allocation failure
#define JPEG_ERROR_INCOMPLETE    -4   // Incomplete JPEG data
#define JPEG_ERROR_NO_SCANS      -5   // No complete scans found
```

### 3. Helper Functions for Scan Boundary Detection

#### Core Scan Detection Logic:
```c
/**
 * Find all complete scan boundaries in JPEG data
 */
typedef struct {
    size_t *scan_positions;    // Array of scan end positions
    int scan_count;           // Number of complete scans found
    size_t last_scan_end;     // End position of last complete scan
} scan_info_t;

static int find_scan_boundaries(const uint8_t *data, size_t data_size, scan_info_t *scan_info);

/**
 * Validate JPEG format and find SOI marker
 */
static int validate_jpeg_format(jpeg_parse_context_t *ctx);

/**
 * Generate complete JPEG up to specified scan level
 */
static int generate_scan_jpeg(const uint8_t *input_data, size_t input_size,
                             size_t scan_end_pos, uint8_t **output_data, 
                             size_t *output_size);
```

### 4. Memory Management Strategy

#### Self-Contained Memory Pattern:
```c
// Memory allocation with error handling
static uint8_t* allocate_jpeg_buffer(size_t size) {
    uint8_t *buffer = malloc(size);
    if (!buffer) {
        return NULL;
    }
    return buffer;
}

// Safe buffer copying with size validation
static int copy_jpeg_data(const uint8_t *src, size_t src_size,
                         uint8_t *dst, size_t dst_capacity) {
    if (src_size > dst_capacity) {
        return JPEG_ERROR_MEMORY;
    }
    memcpy(dst, src, src_size);
    return JPEG_SUCCESS;
}

// Complete cleanup function
static void cleanup_jpeg_processing(uint8_t **output_data) {
    if (output_data && *output_data) {
        free(*output_data);
        *output_data = NULL;
    }
}
```

### 5. Error Handling Strategy

#### Comprehensive Error Management:
```c
// Input validation at function entry
static int validate_input_parameters(const uint8_t *data, size_t data_size,
                                   uint8_t **output_data, size_t *output_size) {
    if (!data || data_size == 0) {
        return JPEG_ERROR_INVALID_PARAM;
    }
    if (!output_data || !output_size) {
        return JPEG_ERROR_INVALID_PARAM;
    }
    if (data_size < 4) { // Minimum JPEG size (SOI + EOI)
        return JPEG_ERROR_INVALID_DATA;
    }
    return JPEG_SUCCESS;
}

// JPEG format validation
static int validate_jpeg_markers(const uint8_t *data, size_t data_size) {
    // Check SOI marker
    if (data_size < 2 || data[0] != 0xFF || data[1] != 0xD8) {
        return JPEG_ERROR_INVALID_DATA;
    }
    
    // Check for EOI marker (may not be present in incomplete data)
    if (data_size >= 2 && 
        data[data_size - 2] == 0xFF && 
        data[data_size - 1] == 0xD9) {
        return JPEG_SUCCESS; // Complete JPEG
    }
    
    return JPEG_ERROR_INCOMPLETE; // Incomplete but potentially valid
}
```

## Detailed Implementation Plan

### Phase 1: Code Cleanup and Foundation (Day 1)

#### Task 1.1: Remove Streaming-Related Code
- [ ] Remove streaming API functions (`init_jpeg_stream`, `process_jpeg_stream`, etc.)
- [ ] Remove streaming state structures and global variables
- [ ] Remove legacy file API (`process_jpg`, `usage`)
- [ ] Remove global variables (`jpg_buff`, `size`, `cur_pos`)
- [ ] Remove legacy wrapper functions (`read_two`, `read_one`, etc.)

#### Task 1.2: Clean Up Headers and Constants
- [ ] Remove unused error codes and constants
- [ ] Keep essential JPEG markers and parsing constants
- [ ] Update error code definitions for new API
- [ ] Remove streaming-specific buffer size constants

#### Task 1.3: Preserve Core Parsing Functions
- [ ] Keep context-aware parsing functions unchanged
- [ ] Ensure they don't depend on global variables
- [ ] Add proper error documentation to each function
- [ ] Validate function signatures are appropriate for new use case

### Phase 2: Core Function Implementation (Day 2-3)

#### Task 2.1: Implement process_jpeg_data() Skeleton
```c
int process_jpeg_data(const uint8_t *data, size_t data_size, 
                     uint8_t **output_data, size_t *output_size) {
    // Initialize output parameters
    *output_data = NULL;
    *output_size = 0;
    
    // Input validation
    int result = validate_input_parameters(data, data_size, output_data, output_size);
    if (result != JPEG_SUCCESS) {
        return result;
    }
    
    // JPEG format validation
    result = validate_jpeg_markers(data, data_size);
    if (result == JPEG_ERROR_INVALID_DATA) {
        return result;
    }
    
    // Parse for scan boundaries
    scan_info_t scan_info = {0};
    result = find_scan_boundaries(data, data_size, &scan_info);
    if (result != JPEG_SUCCESS) {
        cleanup_scan_info(&scan_info);
        return result;
    }
    
    // Handle scan results
    if (scan_info.scan_count == 0) {
        cleanup_scan_info(&scan_info);
        return JPEG_ERROR_NO_SCANS;
    }
    
    // Generate output JPEG for highest complete scan
    result = generate_scan_jpeg(data, data_size, scan_info.last_scan_end,
                               output_data, output_size);
    
    cleanup_scan_info(&scan_info);
    
    if (result == JPEG_SUCCESS) {
        return scan_info.scan_count; // Return scan level
    }
    
    return result;
}
```

#### Task 2.2: Implement Scan Boundary Detection
```c
static int find_scan_boundaries(const uint8_t *data, size_t data_size, scan_info_t *scan_info) {
    jpeg_parse_context_t ctx = {
        .buffer = (uint8_t*)data, // Cast away const for internal use
        .buffer_size = data_size,
        .current_pos = 0,
        .error_code = JPEG_SUCCESS
    };
    
    // Validate SOI marker
    uint16_t soi_marker;
    int result = read_two_context(&ctx, &soi_marker);
    if (result != JPEG_SUCCESS || soi_marker != 0xFFD8) {
        return JPEG_ERROR_INVALID_DATA;
    }
    
    // Allocate initial scan positions array
    scan_info->scan_positions = malloc(sizeof(size_t) * 10); // Initial capacity
    if (!scan_info->scan_positions) {
        return JPEG_ERROR_MEMORY;
    }
    
    scan_info->scan_count = 0;
    scan_info->last_scan_end = 2; // After SOI
    
    // Parse markers to find SOS boundaries
    while (ctx.current_pos < ctx.buffer_size) {
        uint8_t marker;
        result = next_marker_context(&ctx, &marker);
        
        if (result != JPEG_SUCCESS) {
            if (result == JPEG_ERROR_PREMATURE_EOF) {
                break; // Incomplete data, stop parsing
            }
            return result;
        }
        
        if (marker == M_SOS) {
            // Found start of scan - find its end
            size_t sos_start = ctx.current_pos - 2; // Include marker
            result = skip_SOS_context(&ctx);
            
            if (result == JPEG_SUCCESS) {
                // Complete scan found
                scan_info->scan_positions[scan_info->scan_count] = ctx.current_pos;
                scan_info->last_scan_end = ctx.current_pos;
                scan_info->scan_count++;
                
                // Expand array if needed
                if (scan_info->scan_count % 10 == 0) {
                    size_t new_capacity = scan_info->scan_count + 10;
                    size_t *new_positions = realloc(scan_info->scan_positions, 
                                                   sizeof(size_t) * new_capacity);
                    if (!new_positions) {
                        return JPEG_ERROR_MEMORY;
                    }
                    scan_info->scan_positions = new_positions;
                }
            } else if (result == JPEG_ERROR_PREMATURE_EOF) {
                // Incomplete scan - stop here
                break;
            } else {
                return result;
            }
        } else if (marker == M_EOI) {
            // End of image found
            break;
        } else {
            // Skip other markers
            result = skip_marker_context(&ctx);
            if (result != JPEG_SUCCESS) {
                if (result == JPEG_ERROR_PREMATURE_EOF) {
                    break;
                }
                return result;
            }
        }
    }
    
    return JPEG_SUCCESS;
}

static void cleanup_scan_info(scan_info_t *scan_info) {
    if (scan_info->scan_positions) {
        free(scan_info->scan_positions);
        scan_info->scan_positions = NULL;
    }
    scan_info->scan_count = 0;
    scan_info->last_scan_end = 0;
}
```

#### Task 2.3: Implement JPEG Generation
```c
static int generate_scan_jpeg(const uint8_t *input_data, size_t input_size,
                             size_t scan_end_pos, uint8_t **output_data, 
                             size_t *output_size) {
    // Calculate output size (scan data + EOI marker)
    size_t output_size_needed = scan_end_pos + 2;
    
    // Allocate output buffer
    uint8_t *output = allocate_jpeg_buffer(output_size_needed);
    if (!output) {
        return JPEG_ERROR_MEMORY;
    }
    
    // Copy scan data
    int result = copy_jpeg_data(input_data, scan_end_pos, output, output_size_needed);
    if (result != JPEG_SUCCESS) {
        free(output);
        return result;
    }
    
    // Add EOI marker if not already present
    if (scan_end_pos >= 2 && 
        input_data[scan_end_pos - 2] == 0xFF && 
        input_data[scan_end_pos - 1] == 0xD9) {
        // EOI already present
        *output_size = scan_end_pos;
    } else {
        // Add EOI marker
        output[scan_end_pos] = 0xFF;
        output[scan_end_pos + 1] = 0xD9;
        *output_size = scan_end_pos + 2;
    }
    
    *output_data = output;
    return JPEG_SUCCESS;
}
```

### Phase 3: Error Handling and Validation (Day 4)

#### Task 3.1: Implement Comprehensive Input Validation
```c
static int validate_input_parameters(const uint8_t *data, size_t data_size,
                                   uint8_t **output_data, size_t *output_size) {
    // Check for null pointers
    if (!data || !output_data || !output_size) {
        return JPEG_ERROR_INVALID_PARAM;
    }
    
    // Check for reasonable data size
    if (data_size == 0) {
        return JPEG_ERROR_INVALID_PARAM;
    }
    
    // Check for minimum JPEG size (SOI + minimal data)
    if (data_size < 4) {
        return JPEG_ERROR_INVALID_DATA;
    }
    
    // Check for maximum reasonable size (prevent memory exhaustion)
    if (data_size > 100 * 1024 * 1024) { // 100MB limit
        return JPEG_ERROR_INVALID_PARAM;
    }
    
    return JPEG_SUCCESS;
}

static int validate_jpeg_format(const uint8_t *data, size_t data_size) {
    // Check SOI marker
    if (data_size < 2 || data[0] != 0xFF || data[1] != 0xD8) {
        return JPEG_ERROR_INVALID_DATA;
    }
    
    // Basic validation - look for reasonable marker patterns
    int found_sos = 0;
    for (size_t i = 2; i < data_size - 1; i++) {
        if (data[i] == 0xFF) {
            uint8_t marker = data[i + 1];
            // Check for common markers
            if (marker == 0xDA) { // SOS
                found_sos = 1;
                break;
            } else if (marker == 0xD9) { // EOI
                break;
            }
        }
    }
    
    if (!found_sos && data_size > 1024) {
        // Large file without SOS marker is likely invalid
        return JPEG_ERROR_INVALID_DATA;
    }
    
    return JPEG_SUCCESS;
}
```

#### Task 3.2: Add Memory Safety Checks
```c
// Add bounds checking to all parsing functions
static int safe_read_two_context(jpeg_parse_context_t *ctx, uint16_t *result) {
    if (ctx->current_pos + 1 >= ctx->buffer_size) {
        ctx->error_code = JPEG_ERROR_PREMATURE_EOF;
        return JPEG_ERROR_PREMATURE_EOF;
    }
    
    uint16_t value = ctx->buffer[ctx->current_pos++] << 8;
    value += ctx->buffer[ctx->current_pos++];
    *result = value;
    return JPEG_SUCCESS;
}

// Add buffer overflow protection
static int ensure_buffer_bounds(size_t pos, size_t needed, size_t buffer_size) {
    if (pos > buffer_size || needed > buffer_size || pos + needed > buffer_size) {
        return JPEG_ERROR_INVALID_DATA;
    }
    return JPEG_SUCCESS;
}
```

### Phase 4: Build System Updates (Day 5)

#### Task 4.1: Update Build Scripts
```bash
# Updated build_jsk_web.sh
#!/bin/bash

emcc jsk_web.c -o image_web.js \
  -s EXPORTED_FUNCTIONS='["_process_jpeg_data","_malloc","_free"]' \
  -s EXPORTED_RUNTIME_METHODS='ccall,cwrap' \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s MALLOC=emmalloc \
  -s FREE=emfree \
  -O2

# Updated build_jsk_web_debug.sh
#!/bin/bash

emcc jsk_web.c -g -o image_web.js \
  -s EXPORTED_FUNCTIONS='["_process_jpeg_data","_malloc","_free"]' \
  -s EXPORTED_RUNTIME_METHODS='ccall,cwrap' \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s MALLOC=emmalloc \
  -s FREE=emfree \
  -s ASSERTIONS=1 \
  -s SAFE_HEAP=1
```

#### Task 4.2: Update package.json
```json
{
  "scripts": {
    "build-wasm": "emcc jsk_web.c -o image_web.js -s EXPORTED_FUNCTIONS='[\\\"_process_jpeg_data\\\",\\\"_malloc\\\",\\\"_free\\\"]' -s EXPORTED_RUNTIME_METHODS='ccall,cwrap' -s ALLOW_MEMORY_GROWTH=1 -s MALLOC=emmalloc -s FREE=emfree -O2",
    "build-wasm-debug": "emcc jsk_web.c -g -o image_web.js -s EXPORTED_FUNCTIONS='[\\\"_process_jpeg_data\\\",\\\"_malloc\\\",\\\"_free\\\"]' -s EXPORTED_RUNTIME_METHODS='ccall,cwrap' -s ALLOW_MEMORY_GROWTH=1 -s MALLOC=emmalloc -s FREE=emfree -s ASSERTIONS=1 -s SAFE_HEAP=1",
    "serve": "bun serve.js"
  }
}
```

### Phase 5: JavaScript Integration (Day 6)

#### Task 5.1: Create Simplified JavaScript Wrapper
```javascript
class SimplifiedJPEGProcessor {
    constructor() {
        this.module = null;
        this.initialized = false;
    }
    
    async init() {
        if (typeof Module === 'undefined') {
            throw new Error('Emscripten Module not loaded');
        }
        
        this.module = await Module;
        this.initialized = true;
    }
    
    processJPEGData(data) {
        if (!this.initialized) {
            throw new Error('JPEG processor not initialized');
        }
        
        if (!(data instanceof Uint8Array)) {
            throw new Error('Data must be a Uint8Array');
        }
        
        // Allocate WASM memory for input data
        const inputPtr = this.module._malloc(data.length);
        if (inputPtr === 0) {
            throw new Error('Failed to allocate memory for input data');
        }
        
        try {
            // Copy input data to WASM memory
            this.module.HEAPU8.set(data, inputPtr);
            
            // Allocate pointers for output parameters
            const outputDataPtr = this.module._malloc(4);
            const outputSizePtr = this.module._malloc(4);
            
            if (outputDataPtr === 0 || outputSizePtr === 0) {
                throw new Error('Failed to allocate memory for output parameters');
            }
            
            try {
                // Call C function
                const result = this.module._process_jpeg_data(
                    inputPtr, data.length, outputDataPtr, outputSizePtr
                );
                
                // Handle results
                if (result > 0) {
                    // Success - scan found
                    const outputDataAddr = this.module.getValue(outputDataPtr, '*');
                    const outputSize = this.module.getValue(outputSizePtr, '*');
                    
                    if (outputDataAddr !== 0 && outputSize > 0) {
                        // Create copy of output data
                        const outputData = new Uint8Array(outputSize);
                        outputData.set(this.module.HEAPU8.subarray(
                            outputDataAddr, outputDataAddr + outputSize
                        ));
                        
                        // Free the C-allocated memory
                        this.module._free(outputDataAddr);
                        
                        return {
                            scanLevel: result,
                            jpegData: outputData,
                            success: true
                        };
                    }
                } else if (result === 0) {
                    // No complete scans found
                    return {
                        scanLevel: 0,
                        jpegData: null,
                        success: false,
                        error: 'No complete scans found'
                    };
                } else {
                    // Error occurred
                    const errorMessages = {
                        [-1]: 'Invalid parameters',
                        [-2]: 'Invalid JPEG data',
                        [-3]: 'Memory allocation failed',
                        [-4]: 'Incomplete JPEG data',
                        [-5]: 'No complete scans found'
                    };
                    
                    return {
                        scanLevel: 0,
                        jpegData: null,
                        success: false,
                        error: errorMessages[result] || `Unknown error: ${result}`
                    };
                }
            }
            finally {
                // Clean up output parameter memory
                if (outputDataPtr !== 0) this.module._free(outputDataPtr);
                if (outputSizePtr !== 0) this.module._free(outputSizePtr);
            }
        }
        finally {
            // Clean up input memory
            if (inputPtr !== 0) this.module._free(inputPtr);
        }
    }
}

// Usage example
async function processJPEG(jpegData) {
    const processor = new SimplifiedJPEGProcessor();
    await processor.init();
    
    const result = processor.processJPEGData(jpegData);
    
    if (result.success) {
        console.log(`Found scan level ${result.scanLevel}, size: ${result.jpegData.length} bytes`);
        
        // Create blob for display
        const blob = new Blob([result.jpegData], { type: 'image/jpeg' });
        const url = URL.createObjectURL(blob);
        
        return { url, scanLevel: result.scanLevel };
    } else {
        console.error('JPEG processing failed:', result.error);
        return null;
    }
}
```

### Phase 6: Testing and Validation (Day 7-8)

#### Task 6.1: Create Unit Tests
```c
// test_simplified_api.c
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>

// Test data samples
static uint8_t simple_jpeg[] = {
    0xFF, 0xD8, // SOI
    0xFF, 0xE0, 0x00, 0x10, // APP0
    0xFF, 0xDA, 0x00, 0x08, // SOS
    0x01, 0x02, 0x03, 0x04, // Scan data
    0xFF, 0xD9  // EOI
};

static uint8_t progressive_jpeg[] = {
    0xFF, 0xD8, // SOI
    0xFF, 0xE0, 0x00, 0x10, // APP0
    0xFF, 0xDA, 0x00, 0x08, // First SOS
    0x01, 0x02, 0x03, 0x04, // First scan data
    0xFF, 0xDA, 0x00, 0x08, // Second SOS
    0x05, 0x06, 0x07, 0x08, // Second scan data
    0xFF, 0xD9  // EOI
};

void test_basic_functionality() {
    uint8_t *output_data = NULL;
    size_t output_size = 0;
    
    // Test simple JPEG
    int result = process_jpeg_data(simple_jpeg, sizeof(simple_jpeg), 
                                  &output_data, &output_size);
    
    assert(result > 0); // Should find at least one scan
    assert(output_data != NULL);
    assert(output_size > 0);
    
    // Verify output is valid JPEG
    assert(output_data[0] == 0xFF && output_data[1] == 0xD8); // SOI
    assert(output_data[output_size - 2] == 0xFF && 
           output_data[output_size - 1] == 0xD9); // EOI
    
    free(output_data);
    printf("✓ Basic functionality test passed\n");
}

void test_progressive_jpeg() {
    uint8_t *output_data = NULL;
    size_t output_size = 0;
    
    int result = process_jpeg_data(progressive_jpeg, sizeof(progressive_jpeg), 
                                  &output_data, &output_size);
    
    assert(result == 2); // Should find 2 scans
    assert(output_data != NULL);
    assert(output_size > 0);
    
    free(output_data);
    printf("✓ Progressive JPEG test passed\n");
}

void test_error_handling() {
    uint8_t *output_data = NULL;
    size_t output_size = 0;
    
    // Test invalid parameters
    int result = process_jpeg_data(NULL, 100, &output_data, &output_size);
    assert(result == JPEG_ERROR_INVALID_PARAM);
    
    // Test invalid data
    uint8_t invalid_data[] = {0x01, 0x02, 0x03};
    result = process_jpeg_data(invalid_data, sizeof(invalid_data), 
                              &output_data, &output_size);
    assert(result == JPEG_ERROR_INVALID_DATA);
    
    // Test incomplete JPEG
    uint8_t incomplete_jpeg[] = {0xFF, 0xD8, 0xFF, 0xE0};
    result = process_jpeg_data(incomplete_jpeg, sizeof(incomplete_jpeg), 
                              &output_data, &output_size);
    assert(result <= 0); // Should not find complete scans
    
    printf("✓ Error handling test passed\n");
}

int main() {
    printf("Running simplified API tests...\n");
    
    test_basic_functionality();
    test_progressive_jpeg();
    test_error_handling();
    
    printf("✓ All tests passed!\n");
    return 0;
}
```

#### Task 6.2: Create Integration Tests
```javascript
// test_simplified_integration.html
<!DOCTYPE html>
<html>
<head>
    <title>Simplified API Integration Test</title>
</head>
<body>
    <h1>Simplified WebAssembly API Test</h1>
    <div id="results"></div>
    
    <script src="image_web.js"></script>
    <script>
        class SimplifiedJPEGProcessor {
            // ... (implementation from Phase 5.1)
        }
        
        async function runTests() {
            const results = document.getElementById('results');
            
            try {
                const processor = new SimplifiedJPEGProcessor();
                await processor.init();
                
                // Test with sample data
                const testJPEG = new Uint8Array([
                    0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10,
                    0xFF, 0xDA, 0x00, 0x08,
                    0x01, 0x02, 0x03, 0x04,
                    0xFF, 0xD9
                ]);
                
                const result = processor.processJPEGData(testJPEG);
                
                if (result.success) {
                    results.innerHTML = `
                        <p>✓ Test passed!</p>
                        <p>Scan level: ${result.scanLevel}</p>
                        <p>Output size: ${result.jpegData.length} bytes</p>
                        <img src="data:image/jpeg;base64,${btoa(String.fromCharCode(...result.jpegData))}">
                    `;
                } else {
                    results.innerHTML = `<p>✗ Test failed: ${result.error}</p>`;
                }
            } catch (error) {
                results.innerHTML = `<p>✗ Error: ${error.message}</p>`;
            }
        }
        
        runTests();
    </script>
</body>
</html>
```

## Memory Management Details

### Allocation Strategy
1. **Input Data**: JavaScript allocates and passes pointer to WASM
2. **Output Data**: C function allocates, JavaScript copies and frees
3. **Temporary Data**: All temporary allocations are cleaned up before return
4. **Error Paths**: All allocated memory is freed on error conditions

### Memory Safety Checklist
- [ ] All malloc calls have corresponding free calls
- [ ] Buffer bounds checking on all memory operations
- [ ] Input validation prevents buffer overflows
- [ ] Error paths clean up all allocations
- [ ] No memory leaks in success or error paths

## Error Handling Strategy

### Error Code Mapping
```c
// C error codes to JavaScript error messages
const errorMap = {
    [-1]: 'Invalid parameters - check input data and pointers',
    [-2]: 'Invalid JPEG format - file is not a valid JPEG',
    [-3]: 'Memory allocation failed - insufficient memory',
    [-4]: 'Incomplete JPEG data - file appears to be truncated',
    [-5]: 'No complete scans found - no usable scan data available'
};
```

### Validation Layers
1. **Input Validation**: Check parameters before processing
2. **Format Validation**: Verify JPEG format markers
3. **Bounds Checking**: Prevent buffer overflows
4. **Memory Validation**: Check allocation results
5. **Output Validation**: Ensure output data is valid

## Testing Strategy

### Test Coverage Areas
- [ ] Basic JPEG processing functionality
- [ ] Progressive JPEG with multiple scans
- [ ] Error handling for invalid inputs
- [ ] Memory management and leak detection
- [ ] Edge cases (empty data, oversized data)
- [ ] Integration with JavaScript wrapper
- [ ] Browser compatibility testing

### Test Data Requirements
- Simple baseline JPEG files
- Progressive JPEG files with multiple scans
- Invalid/malformed JPEG files
- Incomplete/truncated JPEG files
- Large JPEG files for memory testing

## Migration Guide

### From Streaming API to Simplified API

**Old Pattern:**
```javascript
const processor = new JPEGStreamProcessor();
await processor.init();

const result = processor.processChunk(chunk);
if (result.jpegData) {
    // Handle scan data
}

processor.cleanup();
```

**New Pattern:**
```javascript
const processor = new SimplifiedJPEGProcessor();
await processor.init();

const result = processor.processJPEGData(completeData);
if (result.success) {
    // Handle complete scan data
    console.log(`Scan level: ${result.scanLevel}`);
}
```

### Key Differences
1. **No initialization required** (except loading WASM module)
2. **Single function call** instead of streaming chunks
3. **Self-contained memory management**
4. **Simplified error handling**
5. **No cleanup required**

## Success Criteria

### Functional Requirements ✅
- [ ] `process_jpeg_data()` function implemented and working
- [ ] Correct scan boundary detection for progressive JPEGs
- [ ] Proper memory allocation and cleanup
- [ ] Comprehensive error handling and validation
- [ ] JavaScript wrapper working correctly

### Performance Requirements ✅
- [ ] Processing time comparable to streaming API
- [ ] Memory usage stays within reasonable bounds
- [ ] No memory leaks in extended usage
- [ ] Efficient handling of large JPEG files

### Quality Requirements ✅
- [ ] All streaming code removed cleanly
- [ ] Code is well-documented and maintainable
- [ ] Comprehensive test coverage
- [ ] Cross-browser compatibility
- [ ] Clear migration documentation

## Risk Mitigation

### Technical Risks
1. **Memory Management Complexity**
   - **Mitigation**: Comprehensive testing with memory profiling tools
   - **Monitoring**: Debug builds with memory tracking

2. **JPEG Format Edge Cases**
   - **Mitigation**: Extensive test corpus of real-world JPEG files
   - **Testing**: Include malformed and edge case files

3. **Performance Regression**
   - **Mitigation**: Performance benchmarking against streaming API
   - **Validation**: Ensure comparable processing times

### Migration Risks
1. **Breaking Changes**
   - **Mitigation**: Clear documentation and migration guide
   - **Support**: Provide examples for common use cases

2. **Browser Compatibility**
   - **Mitigation**: Cross-browser testing matrix
   - **Fallback**: Graceful error handling for unsupported environments

## Implementation Timeline

### Day 1: Code Cleanup
- Remove streaming-related functions and global variables
- Clean up headers and constants
- Preserve core parsing functions

### Day 2-3: Core Implementation
- Implement `process_jpeg_data()` function
- Implement scan boundary detection
- Implement JPEG generation logic

### Day 4: Error Handling
- Add comprehensive input validation
- Implement memory safety checks
- Add error code mapping

### Day 5: Build System
- Update build scripts and package.json
- Test compilation and linking
- Validate WASM exports

### Day 6: JavaScript Integration
- Create simplified JavaScript wrapper
- Add usage examples and documentation
- Test browser integration

### Day 7-8: Testing and Validation
- Create and run unit tests
- Perform integration testing
- Validate memory management and error handling

**Total Estimated Time**: 8 days

## Next Steps

1. **Review and Approve**: Review this implementation plan
2. **Environment Setup**: Prepare development environment
3. **Begin Implementation**: Start with Day 1 code cleanup
4. **Regular Testing**: Test each phase before proceeding
5. **Documentation**: Update API documentation
6. **Deployment**: Prepare for production release

This implementation plan provides a comprehensive roadmap for transitioning from the complex streaming API to a simplified, stateless WebAssembly interface while maintaining robustness, performance, and ease of use.