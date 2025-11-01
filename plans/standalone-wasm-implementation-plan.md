# Standalone WebAssembly Implementation Plan

## Overview

This plan details the conversion of the current Emscripten-based WebAssembly module to a standalone WASM module that eliminates Emscripten runtime dependencies while maintaining full API compatibility with the existing streaming interface.

## Current State Analysis

### Existing Architecture
- **C Source**: `jsk_web.c` contains JPEG processing functions
- **Build System**: Uses Emscripten with runtime glue code generation
- **JavaScript Interface**: `streaming_api.js` depends on Emscripten's `Module`, `HEAPU8`, `_malloc`, `_free`
- **Exported Functions**: `_init_jpeg_stream`, `_process_jpeg_stream`, `_get_jpeg_data`, `_get_jpeg_data_size`, `_cleanup_jpeg_stream`, `_malloc`, `_free`
- **Current Build Output**: `image_web.js` (~300KB+ glue) + `image_web.wasm`

### Key Dependencies to Replace
1. `Module` object - Emscripten runtime container
2. `HEAPU8` - Emscripten heap abstraction
3. `_malloc`/`_free` - Emscripten memory management
4. `ccall`/`cwrap` - Emscripten function calling utilities
5. Virtual file system operations (if any)

## Implementation Tasks

### Phase 1: Build System Preparation

#### Task 1.1: Create Standalone Build Scripts
- [ ] Create `build_jsk_web_standalone.sh`
- [ ] Create `build_jsk_web_standalone_debug.sh`
- [ ] Update `package.json` with new build scripts
- [ ] Ensure parallel builds don't conflict

**Technical Details:**
```bash
# Standalone build command
emcc jsk_web.c \
  -s WASM=1 \
  -s SIDE_MODULE=1 \
  -s EXPORTED_FUNCTIONS='["_init_jpeg_stream","_process_jpeg_stream","_get_jpeg_data","_get_jpeg_data_size","_cleanup_jpeg_stream","_malloc","_free"]' \
  -s EXPORTED_RUNTIME_METHODS=[] \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s INITIAL_MEMORY=16MB \
  -s MAX_MEMORY=128MB \
  -O2 \
  -o jsk_web_standalone.wasm
```

#### Task 1.2: Update Package.json Scripts
- [ ] Add `build-wasm-standalone` script
- [ ] Add `build-wasm-standalone-debug` script
- [ ] Keep existing scripts for backward compatibility
- [ ] Add `build-all` script that builds both versions

### Phase 2: Standalone JavaScript Wrapper

#### Task 2.1: Create Core Standalone Wrapper
- [ ] Create `standalone_wrapper.js` with `StandaloneJPEGProcessor` class
- [ ] Implement direct WASM loading using `WebAssembly.instantiateStreaming()`
- [ ] Create WebAssembly.Memory management
- [ ] Implement direct function export access

**Core Structure:**
```javascript
class StandaloneJPEGProcessor {
  constructor() {
    this.wasmModule = null;
    this.memory = null;
    this.exports = null;
    this.isInitialized = false;
    this.currentScanLevel = 0;
  }

  async load() {
    // WASM loading implementation
  }

  init() {
    // Direct call to _init_jpeg_stream
  }

  processChunk(data) {
    // Memory management and processing
  }

  cleanup() {
    // Direct call to _cleanup_jpeg_stream
  }
}
```

#### Task 2.2: Implement Memory Management
- [ ] Replace `HEAPU8` with direct `WebAssembly.Memory` access
- [ ] Create utility functions for memory allocation/deallocation
- [ ] Implement buffer copying between JavaScript and WASM
- [ ] Handle memory growth scenarios

**Memory Management Pattern:**
```javascript
_allocateData(dataArray) {
  const ptr = this.exports._malloc(dataArray.length);
  if (ptr === 0) throw new Error('Memory allocation failed');
  
  const wasmMemory = new Uint8Array(this.memory.buffer);
  wasmMemory.set(dataArray, ptr);
  
  return ptr;
}

_freeData(ptr) {
  this.exports._free(ptr);
}

_getResultData(ptr, size) {
  const wasmMemory = new Uint8Array(this.memory.buffer);
  return new Uint8Array(wasmMemory.subarray(ptr, ptr + size));
}
```

#### Task 2.3: Error Handling and Validation
- [ ] Implement WASM loading error handling
- [ ] Add memory allocation failure handling
- [ ] Validate function exports availability
- [ ] Create fallback mechanisms for unsupported environments

### Phase 3: API Compatibility Layer

#### Task 3.1: Update streaming_api.js
- [ ] Modify `streaming_api.js` to detect and use standalone WASM when available
- [ ] Maintain identical `JPEGStreamProcessor` public API
- [ ] Ensure backward compatibility with existing code
- [ ] Add feature detection for WASM support

**Compatibility Pattern:**
```javascript
class JPEGStreamProcessor {
  constructor() {
    this.useStandalone = false; // Will be set during init
    this.processor = null;
  }

  async init() {
    // Try standalone first, fallback to legacy
    try {
      this.processor = new StandaloneJPEGProcessor();
      await this.processor.load();
      this.useStandalone = true;
    } catch (error) {
      console.warn('Standalone WASM not available, using legacy:', error);
      this.processor = new LegacyJPEGProcessor();
      this.useStandalone = false;
    }
    
    return this.processor.init();
  }

  processChunk(data) {
    return this.processor.processChunk(data);
  }
}
```

#### Task 3.2: Create Legacy Wrapper
- [ ] Create `legacy_wrapper.js` to encapsulate current Emscripten-based approach
- [ ] Ensure legacy wrapper maintains exact current behavior
- [ ] Move Emscripten-specific code to legacy module

### Phase 4: Testing and Validation

#### Task 4.1: Create Comparison Tests
- [ ] Create `test_standalone_vs_legacy.html` for side-by-side comparison
- [ ] Implement identical test scenarios for both implementations
- [ ] Validate output byte-for-byte consistency
- [ ] Test memory usage and performance characteristics

**Test Structure:**
```javascript
async function compareImplementations(testImageData) {
  const legacy = new LegacyJPEGProcessor();
  const standalone = new StandaloneJPEGProcessor();
  
  await standalone.load();
  
  // Test both implementations
  const legacyResult = await testProcessor(legacy, testImageData);
  const standaloneResult = await testProcessor(standalone, testImageData);
  
  // Compare results
  assertArraysEqual(legacyResult.jpegData, standaloneResult.jpegData);
  assertEquals(legacyResult.scanLevel, standaloneResult.scanLevel);
}
```

#### Task 4.2: Update Existing Tests
- [ ] Modify `test_streaming.html` to support both implementations
- [ ] Update `test_backward_compatibility.html` for legacy validation
- [ ] Update Node.js test files for both environments
- [ ] Add automated test runner for both implementations

#### Task 4.3: Performance Benchmarking
- [ ] Create performance comparison tests
- [ ] Measure bundle size differences
- [ ] Test loading time improvements
- [ ] Validate memory usage efficiency

### Phase 5: Documentation and Examples

#### Task 5.1: Update Documentation
- [ ] Update `README.md` with standalone WASM instructions
- [ ] Create `STANDALONE_WASM.md` migration guide
- [ ] Update `STREAMING_API.md` with new architecture details
- [ ] Document build process differences

#### Task 5.2: Create New Examples
- [ ] Create `standalone_example.html` demonstrating direct WASM usage
- [ ] Update `streaming_example.html` to use new unified API
- [ ] Create `migration_example.html` showing transition path
- [ ] Add Node.js examples for standalone usage

#### Task 5.3: Update Build Documentation
- [ ] Document new build targets and their purposes
- [ ] Explain differences between standalone and legacy builds
- [ ] Provide troubleshooting guide for common issues

### Phase 6: Migration and Deployment

#### Task 6.1: File Structure Reorganization
- [ ] Create `legacy/` directory for old build outputs
- [ ] Update build scripts to output to appropriate directories
- [ ] Ensure clean separation between standalone and legacy files

**New File Structure:**
```
├── jsk_web.c
├── standalone_wrapper.js
├── legacy_wrapper.js
├── streaming_api.js (updated)
├── jsk_web_standalone.wasm
├── legacy/
│   ├── image_web.js
│   └── image_web.wasm
└── tests/
    ├── test_standalone.html
    ├── test_legacy.html
    └── test_comparison.html
```

#### Task 6.2: Deployment Preparation
- [ ] Update deployment scripts to include both versions
- [ ] Create version detection logic for CDN distribution
- [ ] Prepare migration documentation for users

## Technical Implementation Details

### Memory Management Strategy

1. **WebAssembly.Memory Configuration**
   - Initial: 16MB (256 pages of 64KB each)
   - Maximum: 128MB (2048 pages)
   - Growth: Automatic when needed

2. **Memory Access Pattern**
   ```javascript
   // Instead of: Module.HEAPU8.set(data, ptr)
   const wasmMemory = new Uint8Array(this.memory.buffer);
   wasmMemory.set(data, ptr);
   ```

3. **Memory Safety**
   - Bounds checking for all memory operations
   - Automatic cleanup on errors
   - Memory leak prevention

### Function Export Interface

The standalone WASM will export these functions directly:
- `_init_jpeg_stream(): number` - Returns 0 on success
- `_process_jpeg_stream(ptr: number, size: number): number` - Returns scan level or error code
- `_get_jpeg_data(): number` - Returns pointer to JPEG data
- `_get_jpeg_data_size(): number` - Returns size of JPEG data
- `_cleanup_jpeg_stream(): void` - Cleanup resources
- `_malloc(size: number): number` - Allocate memory
- `_free(ptr: number): void` - Free memory

### Error Handling Strategy

1. **WASM Loading Errors**
   - Network failures
   - Compilation errors
   - Missing WebAssembly support

2. **Runtime Errors**
   - Memory allocation failures
   - Invalid function calls
   - Data processing errors

3. **Fallback Mechanism**
   - Automatic detection of standalone support
   - Graceful degradation to legacy implementation
   - Clear error messages for debugging

## Testing Strategy

### Unit Tests
- [ ] Test each exported function individually
- [ ] Validate memory management operations
- [ ] Test error conditions and edge cases
- [ ] Verify memory cleanup

### Integration Tests
- [ ] End-to-end JPEG processing workflow
- [ ] Multiple scan extraction validation
- [ ] Large file handling
- [ ] Memory stress testing

### Compatibility Tests
- [ ] Cross-browser testing (Chrome, Firefox, Safari, Edge)
- [ ] Node.js environment testing
- [ ] Mobile browser compatibility
- [ ] Various JPEG format support

### Performance Tests
- [ ] Bundle size comparison
- [ ] Loading time measurement
- [ ] Processing speed benchmarks
- [ ] Memory usage analysis

## Migration Timeline

### Week 1: Build System and Core Wrapper
- Implement standalone build scripts
- Create basic standalone wrapper
- Set up memory management

### Week 2: API Compatibility and Testing
- Implement compatibility layer
- Create comparison tests
- Validate functionality parity

### Week 3: Documentation and Examples
- Update all documentation
- Create new examples
- Prepare migration guides

### Week 4: Final Testing and Deployment
- Comprehensive testing
- Performance validation
- Deployment preparation

## Success Criteria

1. **Functional Parity**: Standalone implementation produces identical results to legacy
2. **Performance Improvement**: Reduced bundle size and faster loading
3. **API Compatibility**: Existing code works without changes
4. **Browser Support**: Works in all modern browsers with WebAssembly support
5. **Documentation**: Complete migration guide and examples

## Risk Mitigation

### Technical Risks
- **Memory Management Complexity**: Mitigated by thorough testing and validation
- **Browser Compatibility**: Addressed through comprehensive cross-browser testing
- **Performance Regression**: Monitored through benchmarking

### Migration Risks
- **Breaking Changes**: Prevented by maintaining API compatibility
- **User Confusion**: Addressed through clear documentation and examples
- **Deployment Issues**: Mitigated by parallel deployment strategy

## Rollback Plan

If issues arise during migration:
1. Legacy implementation remains fully functional
2. Users can continue using existing build targets
3. Clear fallback mechanism in compatibility layer
4. Gradual migration allows for controlled rollout

## Next Steps

1. **Immediate**: Begin with Phase 1 - Build System Preparation
2. **Priority**: Focus on core standalone wrapper implementation
3. **Validation**: Early testing to ensure functional parity
4. **Communication**: Regular updates on migration progress

This implementation plan provides a comprehensive roadmap for converting to standalone WebAssembly while maintaining full backward compatibility and improving overall performance and portability.