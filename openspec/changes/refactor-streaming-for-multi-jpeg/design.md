# Design: Refactor Streaming for Multi-JPEG Support

## Architecture Overview

The refactored architecture moves from a stateful streaming model to a stateless processing model:

```
Current (Stateful):
JavaScript → data chunks → WASM streaming state → incremental processing → results

Proposed (Stateless):
JavaScript → complete JPEG data → WASM process_jpeg() → immediate results
```

## Key Design Decisions

### 1. Stateless Processing
- **Rationale**: Enables concurrent processing of multiple JPEGs
- **Implementation**: Each `process_jpeg()` call is self-contained
- **Benefits**: No shared state, thread-safe, simpler error handling

### 2. JavaScript Data Management
- **Rationale**: JavaScript is better suited for managing multiple data streams
- **Implementation**: JavaScript accumulates data chunks before calling WASM
- **Benefits**: Flexible batching strategies, better memory visibility

### 3. Simplified WASM Interface
- **Rationale**: Reduce complexity and improve maintainability
- **Implementation**: Single function with clear input/output contract
- **Benefits**: Easier testing, better performance, smaller footprint

## Data Flow

```
1. JavaScript receives JPEG data chunks
2. JavaScript accumulates chunks in ArrayBuffer/Uint8Array
3. When enough data is available, JavaScript calls process_jpeg(data)
4. WASM allocates memory, copies data, processes complete JPEG
5. WASM identifies highest complete scan level
6. WASM generates complete JPEG for that scan
7. WASM returns scan level and JPEG data, cleans up memory
8. JavaScript receives results and can process next JPEG
```

## Memory Management Strategy

### WASM Side
- Allocate memory for input data copy
- Allocate memory for output JPEG generation
- Clean up all allocations before function return
- No persistent state between calls

### JavaScript Side
- Manage data accumulation for multiple JPEGs
- Handle concurrent processing requests
- Clean up WASM results after use

## Error Handling

### Input Validation
- Validate JPEG format (SOI/EOI markers)
- Handle malformed data gracefully
- Return clear error codes

### Memory Safety
- Check allocation success
- Validate buffer boundaries
- Prevent memory leaks

## Performance Considerations

### Optimizations
- Minimize memory copies where possible
- Efficient scan boundary detection
- Fast JPEG generation

### Trade-offs
- Slightly more JavaScript work for data management
- Increased memory allocation frequency
- Better overall system throughput for multi-JPEG scenarios

## Compatibility Impact

### Breaking Changes
- Existing streaming API will be removed
- `standalone_wrapper.js` interface will change
- No backward compatibility maintained

### Migration Path
- Applications using current streaming API will need updates
- New simplified interface should reduce migration complexity
- Clear documentation for new usage patterns