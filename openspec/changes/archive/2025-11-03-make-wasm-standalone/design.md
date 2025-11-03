# Standalone WASM Design

## Current Architecture

The current implementation uses Emscripten's default JavaScript glue:

```
JavaScript (streaming_api.js)
    ↓
Emscripten Glue (image_web.js)
    ↓
WebAssembly Module
    ↓
C Functions (jsk_web.c)
```

**Current Issues:**
- Large `image_web.js` file (~300KB+) with Emscripten runtime
- Dependency on Emscripten-specific APIs (`Module`, `HEAPU8`, `FS`)
- Complex memory management through Emscripten's heap
- Virtual file system dependencies for some operations

## Proposed Architecture

The new standalone architecture:

```
JavaScript (standalone_wrapper.js)
    ↓
WebAssembly Module (direct)
    ↓
C Functions (jsk_web.c)
```

**Key Changes:**
1. **Direct WASM Loading**: Use `WebAssembly.instantiateStreaming()`
2. **Memory Management**: Direct `WebAssembly.Memory` management
3. **Function Exports**: Direct access to exported C functions
4. **No Runtime Dependencies**: Eliminate Emscripten JavaScript runtime

## Technical Implementation

### Build Configuration

```bash
emcc jsk_web.c \
  -s WASM=1 \
  -s SIDE_MODULE=1 \
  -s EXPORTED_FUNCTIONS='["_init_jpeg_stream","_process_jpeg_stream","_get_jpeg_data","_get_jpeg_data_size","_cleanup_jpeg_stream","_malloc","_free"]' \
  -s EXPORTED_RUNTIME_METHODS=[] \
  -s ALLOW_MEMORY_GROWTH=1 \
  -s INITIAL_MEMORY=16MB \
  -s MAX_MEMORY=128MB \
  -O2 \
  -o jsk_web.wasm
```

**Key Flags:**
- `SIDE_MODULE=1`: Creates standalone WASM without Emscripten runtime
- `EXPORTED_RUNTIME_METHODS=[]`: No runtime methods needed
- `ALLOW_MEMORY_GROWTH=1`: Dynamic memory management
- `O2`: Optimization for smaller size

### JavaScript Wrapper Design

```javascript
class StandaloneJPEGProcessor {
  constructor() {
    this.wasmModule = null;
    this.memory = null;
    this.exports = null;
  }

  async load() {
    const response = await fetch('jsk_web.wasm');
    const wasmBytes = await response.arrayBuffer();
    
    // Create WebAssembly memory
    this.memory = new WebAssembly.Memory({ 
      initial: 256, // 16MB in 64KB pages
      maximum: 2048 // 128MB max
    });
    
    const importObject = {
      env: {
        memory: this.memory,
        abort: () => { throw new Error('WASM abort'); }
      }
    };
    
    const result = await WebAssembly.instantiate(wasmBytes, importObject);
    this.exports = result.instance.exports;
  }
}
```

### Memory Management Strategy

1. **Direct Memory Access**: Use `WebAssembly.Memory` buffer directly
2. **Manual Allocation**: Use exported `_malloc` and `_free` functions
3. **Buffer Sharing**: Pass pointers between JavaScript and WASM
4. **Growth Handling**: Monitor memory usage and grow as needed

### API Compatibility

The new wrapper will maintain the same public API as `streaming_api.js`:

```javascript
// Current API (unchanged)
const processor = new JPEGStreamProcessor();
processor.init();
const result = processor.processChunk(data);
processor.cleanup();
```

## Migration Strategy

### Phase 1: Parallel Implementation
- Keep existing Emscripten-based implementation
- Implement new standalone wrapper alongside
- Add build targets for both approaches

### Phase 2: Testing and Validation
- Create comprehensive tests comparing both implementations
- Validate identical behavior and performance
- Test across different browsers and environments

### Phase 3: Migration
- Update examples and documentation
- Provide migration guide for users
- Eventually deprecate Emscripten-based approach

## Error Handling

### WASM Loading Errors
- Network failures during WASM fetch
- Compilation errors in different environments
- Memory allocation failures

### Runtime Errors
- Invalid function calls
- Memory access violations
- Stack overflow in WASM

### Fallback Strategy
- Detect WASM support
- Provide graceful degradation
- Clear error messages for unsupported environments

## Performance Considerations

### Benefits
- **Smaller Bundle Size**: Eliminate ~300KB of Emscripten runtime
- **Faster Loading**: Direct WASM instantiation
- **Better Memory Efficiency**: Direct memory management
- **Reduced Overhead**: No runtime abstraction layers

### Trade-offs
- **More Complex Setup**: Manual memory management
- **Browser Compatibility**: Need to ensure WASM support
- **Debugging**: More challenging without Emscripten tools

## Testing Strategy

### Unit Tests
- Test each exported function individually
- Validate memory management
- Test error conditions

### Integration Tests
- End-to-end JPEG processing
- Memory leak detection
- Performance benchmarks

### Compatibility Tests
- Different browsers
- Node.js environments
- Various JPEG formats

## File Structure Changes

```
Current:
├── jsk_web.c
├── image_web.js (Emscripten glue)
├── image_web.wasm
└── streaming_api.js

New:
├── jsk_web.c
├── jsk_web.wasm (standalone)
├── standalone_wrapper.js
├── streaming_api.js (updated)
└── legacy/ (for backward compatibility)
    ├── image_web.js
    └── image_web.wasm
```