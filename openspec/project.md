<!-- TASK_MANAGEMENT:bd -->

# Project Context

## Purpose
WebAssembly-based JPEG Progressive Scan Processor - A C library compiled to WebAssembly that parses progressive JPEG files and extracts individual scan levels. The core functionality (`jsk_web.c`) implements low-level JPEG parsing to split progressive JPEGs into separate scan files, enabling analysis of how images render progressively during loading. The web interface serves primarily as a testing/preview mechanism for the WebAssembly module.

## Tech Stack
- **Core**: C programming language with WebAssembly compilation target
- **WebAssembly**: Emscripten compiler toolchain for C-to-WASM compilation
- **JPEG Processing**: Low-level JPEG marker parsing and scan extraction
- **Frontend (Preview)**: Minimal HTML5, Bootstrap 4.3.1, JavaScript for WASM interaction
- **Build System**: Bun package manager, Emscripten compiler
- **Development Server**: Bun.serve for local testing
- **TypeScript**: Configured for type checking (noEmit mode)

## Project Conventions

### C Code Style (Primary Focus)
- **Function Exports**: Export functions with underscore prefix (`_process_jpg`) for Emscripten
- **Memory Management**: Manual malloc/free, careful buffer management
- **Error Handling**: Use `errorxt()` macro for fatal errors, return codes for recoverable errors
- **JPEG Parsing**: Strict adherence to JPEG specification markers (SOI, EOI, SOS, etc.)
- **Global Variables**: Minimal use, documented where necessary (e.g., `jpg_buff`, `cur_pos`)
- **Portability**: Cross-platform C code with WIN32 conditional compilation

### WebAssembly Integration
- **Emscripten Functions**: Use `ccall` and `cwrap` for C-JavaScript interoperability
- **File System**: Leverage Emscripten's virtual FS for temporary file operations
- **Memory Safety**: Clean up allocated memory and temporary files after processing
- **Export API**: Keep exported function interface simple and stable

### Frontend (Secondary - Preview Only)
- **Minimal JavaScript**: Just enough to test WASM functionality
- **Bootstrap Integration**: Use carousel component for scan visualization
- **File Handling**: ArrayBuffer to Int8Array conversion for WASM input

### Testing Strategy
- **C Unit Testing**: Test JPEG parsing logic with various progressive JPEG samples
- **WASM Testing**: Verify compilation and basic functionality
- **Integration Testing**: Test C-JavaScript interface with real JPEG files
- **Manual Testing**: Web interface for visual verification of scan extraction

### Git Workflow
- Focus commits on C code changes and JPEG processing improvements
- Test both debug and production WASM builds before commits
- Verify JPEG parsing correctness with various progressive JPEG samples
- No AI attribution signatures in commits

## Domain Context
- **JPEG Format Specification**: Deep understanding of JPEG markers, segments, and progressive encoding
- **Progressive JPEG Scanning**: Knowledge of how progressive JPEGs store multiple scan passes
- **Binary File Parsing**: Experience with low-level binary data parsing and marker detection
- **WebAssembly Development**: Emscripten compilation, memory management, and JavaScript integration
- **Image Compression**: Understanding of DCT, quantization, and Huffman coding in JPEG context

## Important Constraints
- **Memory Efficiency**: C code must be memory-conscious for WASM environment
- **Performance**: Fast JPEG parsing without excessive memory allocation
- **Correctness**: Strict adherence to JPEG specification to handle all progressive JPEG variants
- **WASM Compatibility**: Avoid C features not supported by Emscripten
- **Error Recovery**: Graceful handling of malformed or non-progressive JPEG files
- **Scan Limits**: Handle up to 999 scans (as noted in code comments)

## External Dependencies
- **Emscripten**: Primary dependency for C-to-WebAssembly compilation
- **Standard C Library**: Use portable C functions for file I/O and memory management
- **Bootstrap 4.3.1**: Minimal UI for preview/testing (not core functionality)
- **Bun**: Package manager and development server (build tooling only)
