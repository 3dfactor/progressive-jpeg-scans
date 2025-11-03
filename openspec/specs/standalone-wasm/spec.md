# standalone-wasm Specification

## Purpose

Transform the WebAssembly build approach from Emscripten-dependent to standalone, delivering significant size and performance improvements while maintaining full API compatibility. This change eliminates Emscripten runtime dependencies and enables direct WebAssembly usage for modern web applications.

## Requirements

### Requirement: Standalone WASM Build
The build system SHALL generate a standalone WebAssembly module without Emscripten JavaScript runtime dependencies, using appropriate Emscripten flags to create a portable WASM-only output.
#### Scenario:
Developer wants to build project for deployment without Emscripten runtime dependencies.

**Given** project has C source code ready for compilation
**When** developer runs standalone build command
**Then** build system should:
- Use `-s WASM=1` flag to ensure WebAssembly output
- Use `-s SIDE_MODULE=1` flag to create standalone module
- Use `-s EXPORTED_RUNTIME_METHODS=[]` to exclude runtime methods
- Use `-O2` optimization flag for smaller output size
- Generate only `.wasm` file without JavaScript glue
- Ensure all required C functions are properly exported

### Requirement: Direct WASM Loading
The JavaScript wrapper SHALL load WebAssembly module directly using `WebAssembly.instantiateStreaming()` without requiring Emscripten's Module object or runtime.
#### Scenario:
Web application needs to load JPEG processing WASM module in a browser environment.

**Given** a standalone WASM file is available
**When** application initializes JPEG processor
**Then** JavaScript wrapper should:
- Use `WebAssembly.instantiateStreaming()` to load WASM module
- Create appropriate WebAssembly.Memory instance for WASM heap
- Provide necessary import objects for WASM instantiation
- Handle loading errors gracefully with meaningful messages
- Make exported functions directly accessible

### Requirement: Direct Memory Management
The JavaScript wrapper SHALL provide direct memory management functions using WebAssembly.Memory and exported C memory functions, eliminating dependency on Emscripten's HEAPU8 and memory abstraction.
#### Scenario:
JavaScript needs to pass data to WASM functions and retrieve results.

**Given** WASM module is loaded and initialized
**When** application needs to process JPEG data
**Then** JavaScript wrapper should:
- Use exported `_malloc` and `_free` functions for memory allocation
- Access WASM memory directly through WebAssembly.Memory buffer
- Create Uint8Array views of WASM memory for data transfer
- Handle memory growth when allocation exceeds current limits
- Clean up allocated memory properly to prevent leaks

### Requirement: Function Export Interface
The standalone WASM module SHALL export all necessary C functions directly without requiring Emscripten's cwrap or ccall runtime methods.
#### Scenario:
JavaScript needs to call JPEG processing functions in WASM module.

**Given** WASM module is instantiated
**When** application calls JPEG processing functions
**Then** system should:
- Export `_init_jpeg_stream` function directly
- Export `_process_jpeg_stream` function directly
- Export `_get_jpeg_data` function directly
- Export `_get_jpeg_data_size` function directly
- Export `_cleanup_jpeg_stream` function directly
- Export `_malloc` and `_free` functions for memory management
- Make functions callable as direct exports from WASM instance

### Requirement: API Compatibility Layer
The JavaScript wrapper SHALL maintain the same public API as the current streaming_api.js to ensure backward compatibility and seamless migration.
#### Scenario:
Existing application using current streaming API should work without changes.

**Given** an existing application uses JPEGStreamProcessor class
**When** application is updated to use standalone WASM
**Then** system should:
- Provide identical JPEGStreamProcessor class interface
- Maintain same method signatures and return values
- Preserve error handling behavior
- Keep callback patterns unchanged
- Ensure no breaking changes to existing code

### Requirement: Build System Integration
The project build system SHALL support both legacy Emscripten builds and new standalone builds, allowing gradual migration and comparison.
#### Scenario:
Developer wants to build both versions for testing and comparison.

**Given** project has both build approaches configured
**When** developer runs build commands
**Then** build system should:
- Provide `build-wasm` command for standalone build
- Provide `build-wasm-legacy` command for Emscripten build
- Generate different output files for each approach
- Allow parallel builds without conflicts
- Include build targets in package.json scripts

### Requirement: Test Suite Updates
All existing tests SHALL be updated to work with both legacy Emscripten approach and new standalone WASM approach, ensuring comprehensive validation.
#### Scenario:
Test suite needs to validate both implementations work correctly.

**Given** project has comprehensive test coverage
**When** tests are executed
**Then** test suite should:
- Run tests against both legacy and standalone implementations
- Compare results for consistency between approaches
- Validate memory management in standalone mode
- Test error handling in both environments
- Ensure performance characteristics are maintained

### Requirement: Documentation and Examples
All documentation and example files SHALL be updated to demonstrate the new standalone WASM approach while maintaining legacy examples for reference.
#### Scenario:
New developer wants to use the library with standalone WASM.

**Given** project has documentation and examples
**When** developer reviews project resources
**Then** documentation should:
- Include standalone WASM integration examples
- Provide migration guide from legacy approach
- Document build process for standalone mode
- Explain memory management differences
- Maintain legacy documentation for backward compatibility

### Requirement: Build Configuration
The build configuration SHALL be updated to support standalone WASM generation while maintaining existing Emscripten build capabilities.
#### Scenario:
Developer needs to configure build for different deployment targets.

**Given** project has existing build scripts
**When** build configuration is updated
**Then** system should:
- Add new build targets for standalone WASM
- Preserve existing build targets for legacy support
- Update package.json scripts appropriately
- Document build options and their use cases
- Ensure both approaches can coexist during development