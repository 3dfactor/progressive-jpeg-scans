# simplified-wasm-api Specification

## Purpose
Define the simplified WebAssembly API for stateless JPEG processing that supports multi-JPEG loading scenarios.

## ADDED Requirements

### Requirement: Stateless JPEG Processing
The WASM module SHALL provide a stateless function that processes complete JPEG data in a single call, handling all memory allocation and cleanup internally.
#### Scenario:
JavaScript application has accumulated complete JPEG data and needs to extract the highest available scan level without maintaining streaming state.

**Given** a complete or partial JPEG data buffer is available in JavaScript
**When** the application calls `process_jpeg_data(data, size)`
**Then** the WASM module should:
- Allocate necessary memory for processing
- Parse the JPEG data to identify scan boundaries
- Determine the highest complete scan level available
- Generate a complete JPEG for that scan level
- Return the scan level and JPEG data
- Clean up all allocated memory before returning

### Requirement: Complete JPEG Data Input
The WASM function SHALL accept complete JPEG data as input, processing the entire buffer to determine scan levels without requiring incremental data feeding.
#### Scenario:
JavaScript provides a complete JPEG buffer that may contain multiple scan levels, and expects the highest complete scan to be extracted.

**Given** a Uint8Array or ArrayBuffer containing JPEG data
**When** the data is passed to the processing function
**Then** the system should:
- Accept the complete data buffer as input
- Parse the entire JPEG structure
- Identify all complete scan boundaries within the data
- Determine the highest scan level that is completely available
- Generate output JPEG containing data up to that scan level

### Requirement: Scan Level and Data Return
The WASM function SHALL return both the detected scan level and the corresponding JPEG data, providing all necessary information for display in a single response.
#### Scenario:
JavaScript needs both the scan level number and the actual JPEG image data to display the progressive scan.

**Given** JPEG processing has completed successfully
**When** the function returns results
**Then** the system should:
- Return the scan level number (0 if no complete scans found)
- Return a complete, valid JPEG buffer for the highest scan level
- Ensure the returned JPEG can be decoded by standard decoders
- Include proper EOI marker in the returned data

### Requirement: Self-Contained Memory Management
The WASM function SHALL handle all memory allocation and cleanup internally, requiring no external memory management from JavaScript.
#### Scenario:
JavaScript calls the processing function without needing to manage WASM memory allocation or cleanup.

**Given** a processing request is initiated
**When** the function executes
**Then** the system should:
- Allocate all necessary memory internally
- Perform processing operations
- Generate output data in allocated memory
- Copy results to return buffer
- Free all allocated memory before returning
- Leave no memory leaks or persistent state

### Requirement: Error Handling and Validation
The WASM function SHALL validate input data and handle errors gracefully, returning appropriate error codes for various failure conditions.
#### Scenario:
JavaScript provides invalid or malformed JPEG data, and the system needs to handle the error gracefully.

**Given** input data may be invalid or malformed
**When** processing is attempted
**Then** the system should:
- Validate JPEG format markers (SOI, etc.)
- Handle malformed data structures
- Return specific error codes for different failure types
- Maintain system stability after errors
- Provide clear error indicators to JavaScript

### REMOVED Requirement: Stream Initialization
The requirement for stream initialization functions is removed as the new approach is stateless.
#### Rationale:
Stateless processing eliminates the need for explicit initialization steps.

### REMOVED Requirement: Incremental Data Processing
The requirement for incremental data processing functions is removed as JavaScript now handles data accumulation.
#### Rationale:
Moving data management to JavaScript simplifies the WASM interface and enables multi-JPEG support.

### REMOVED Requirement: Stream Cleanup
The requirement for stream cleanup functions is removed as there is no persistent state to clean up.
#### Rationale:
Stateless processing eliminates the need for cleanup operations.

### REMOVED Requirement: Memory Management for Streaming
The requirement for streaming-specific memory management is removed in favor of self-contained function memory management.
#### Rationale:
Each function call handles its own memory lifecycle, simplifying the overall system.

### REMOVED Requirement: Backward Compatibility with Streaming API
The requirement to maintain backward compatibility with the existing streaming API is removed.
#### Rationale:
The proposal explicitly states that backward compatibility is not required, allowing for a cleaner, more focused implementation.