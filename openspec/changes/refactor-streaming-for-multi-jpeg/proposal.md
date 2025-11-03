# Refactor Streaming for Multi-JPEG Support

## Why
The current streaming implementation assumes incremental data that is assembled inside WASM, which only works well for single JPEG processing. For multi-JPEG loading scenarios, we need to move data accumulation to JavaScript and simplify the WASM interface to support concurrent processing of multiple JPEGs.

## Problem Statement

The current streaming implementation assumes incremental data that is assembled inside WASM, which only works well for single JPEG processing. For multi-JPEG loading scenarios, the data accumulation should be handled in JavaScript while WASM processes complete JPEG data independently.

## Proposed Solution

Refactor the streaming implementation to:

1. **Move data accumulation to JavaScript**: Remove all buffering logic from C code
2. **Simplify WASM interface**: Create a standalone `process_jpeg()` function that takes complete JPEG data
3. **Self-contained processing**: Each call should allocate memory, process, cleanup, and return results independently
4. **Minimal footprint**: Remove unnecessary backward compatibility and streaming state management

## Key Changes

### C Code (`jsk_web.c`)
- Remove streaming state management (`jpeg_stream_state_t`)
- Remove incremental processing functions (`process_jpeg_stream`, `init_jpeg_stream`, etc.)
- Create new `process_jpeg_data()` function that processes complete JPEG data
- Return scan level and JPEG data for the highest complete scan found
- Handle memory allocation/cleanup within each function call

### JavaScript Wrapper (`standalone_wrapper.js`)
- Simplify to single `process_jpeg(data)` function
- Accept `{Uint8Array|ArrayBuffer} data` parameter
- Return `ProcessChunkResult` type (scan level + jpeg data)
- Make function fully standalone - no initialization required
- Handle all memory management transparently

## Benefits

- **Multi-JPEG Support**: JavaScript can manage multiple concurrent JPEG processing
- **Simplified Architecture**: Clear separation between data management (JS) and processing (WASM)
- **Better Resource Management**: No persistent state in WASM reduces memory footprint
- **Easier Testing**: Standalone function calls are easier to test and debug
- **Cleaner Codebase**: Removal of complex streaming state management

## Implementation Scope

This change focuses on the core processing pipeline and does not need to maintain backward compatibility with existing streaming APIs.