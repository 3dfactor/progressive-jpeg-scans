/**
 * Simplified JPEG Progressive Scan Processor
 * 
 * This wrapper provides a stateless interface for processing complete JPEG data
 * to extract the highest available progressive scan level.
 */

class SimplifiedJPEGProcessor {
  constructor() {
    this.wasmModule = null;
    this.memory = null;
    this.exports = null;
    this.isLoaded = false;
    this.heapOffset = 1024; // Start after static data
  }

  /**
   * Load WebAssembly module
   */
  async load() {
    if (this.isLoaded) {
      return;
    }

    try {
      // Load WASM module
      const wasmResponse = await fetch('jsk_web_simplified.wasm');
      if (!wasmResponse.ok) {
        throw new Error(`Failed to fetch WASM: ${wasmResponse.status}`);
      }

      const wasmBuffer = await wasmResponse.arrayBuffer();
      
      // Create WebAssembly memory with larger initial size
      this.memory = new WebAssembly.Memory({
        initial: 512,    // 32MB (512 * 64KB pages)
        maximum: 2048,   // 128MB (2048 * 64KB pages)
      });

      // Create WASM instance
      const wasmModule = await WebAssembly.instantiate(wasmBuffer, {
        env: {
          memory: this.memory,
          abort: () => { throw new Error('WASM abort'); }
        }
      });

      this.wasmModule = wasmModule.instance;
      this.exports = this.wasmModule.exports;
      this.isLoaded = true;

      // Initialize heap pointer (start from top of memory)
      this.heapOffset = this.memory.buffer.byteLength - 1024; // Reserve 1KB for stack

    } catch (error) {
      throw new Error(`Failed to load WASM module: ${error.message}`);
    }
  }

  /**
   * Allocate memory in WASM for data using our own allocator
   */
  _allocateInWasm(dataArray) {
    const dataSize = dataArray.length;
    const dataPtr = this.heapOffset;
    
    // Align to 4 bytes
    const alignedSize = Math.ceil((dataSize + 3) / 4) * 4;
    this.heapOffset += alignedSize;
    
    if (this.heapOffset >= this.memory.buffer.byteLength) {
      throw new Error('Out of memory');
    }

    // Copy data to WASM memory
    const wasmMemory = new Uint8Array(this.memory.buffer);
    wasmMemory.set(dataArray, dataPtr);

    return dataPtr;
  }

  /**
   * Allocate space on our simple stack
   */
  _allocateStack(bytes) {
    this.stackOffset -= bytes;
    if (this.stackOffset < 0) {
      throw new Error('Stack overflow');
    }
    return this.stackOffset;
  }

  /**
   * Get 32-bit value from WASM memory
   */
  _getUint32(offset) {
    const wasmMemory = new DataView(this.memory.buffer);
    return wasmMemory.getUint32(offset, true); // little-endian
  }

  /**
   * Get result data from WASM memory
   */
  _getResultData(ptr, size) {
    if (ptr === 0 || size === 0) {
      return null;
    }

    const wasmMemory = new Uint8Array(this.memory.buffer);
    const result = new Uint8Array(size);
    result.set(wasmMemory.subarray(ptr, ptr + size));
    return result;
  }

  /**
   * Process complete JPEG data to extract the highest scan level
   * 
   * @param {Uint8Array|ArrayBuffer} data - Complete JPEG data
   * @returns {Promise<{scanLevel: number, jpegData: Uint8Array|null}>}
   */
  async processJpeg(data) {
    if (!this.isLoaded) {
      throw new Error('WASM module not loaded. Call load() first.');
    }

    // Convert input to Uint8Array
    let dataArray;
    if (data instanceof ArrayBuffer) {
      dataArray = new Uint8Array(data);
    } else if (data instanceof Uint8Array) {
      dataArray = data;
    } else {
      throw new Error('Data must be Uint8Array or ArrayBuffer');
    }

    if (dataArray.length === 0) {
      throw new Error('Empty data provided');
    }

    let dataPtr = 0;
    const originalStackOffset = this.stackOffset;

    try {
      // Allocate space for input data
      dataPtr = this._allocateInWasm(dataArray);
      
      // Allocate space for output parameters on stack
      const outputDataOffset = this._allocateStack(8); // 2 pointers (4 bytes each)
      const outputSizeOffset = outputDataOffset + 4; // Second pointer

      // Call the WASM function
      const scanLevel = this.exports._process_jpeg_data(
        dataPtr,
        dataArray.length,
        outputDataOffset,
        outputSizeOffset
      );

      // Handle error codes
      if (scanLevel < 0) {
        const errorMessage = this._getErrorMessage(scanLevel);
        throw new Error(`JPEG processing failed: ${errorMessage}`);
      }

      // Get output data and size from stack
      const resultDataPtr = this._getUint32(outputDataOffset);
      const resultDataSize = this._getUint32(outputSizeOffset);

      let jpegData = null;
      if (scanLevel > 0 && resultDataPtr !== 0 && resultDataSize > 0) {
        jpegData = this._getResultData(resultDataPtr, resultDataSize);
      }

      return {
        scanLevel: scanLevel,
        jpegData: jpegData
      };

    } finally {
      // Restore stack pointer (we don't actually free memory in this simple version)
      this.stackOffset = originalStackOffset;
    }
  }

  /**
   * Convert error codes to human-readable messages
   */
  _getErrorMessage(errorCode) {
    switch (errorCode) {
      case -1: return 'Invalid parameters';
      case -2: return 'Invalid JPEG data';
      case -3: return 'Memory allocation failed';
      case -4: return 'Incomplete JPEG data';
      case -5: return 'No complete scans found';
      default: return `Unknown error code: ${errorCode}`;
    }
  }

  /**
   * Check if the processor is ready
   */
  isReady() {
    return this.isLoaded;
  }
}

// Export for both browser and Node.js environments
if (typeof module !== 'undefined' && module.exports) {
  module.exports = SimplifiedJPEGProcessor;
} else if (typeof window !== 'undefined') {
  window.SimplifiedJPEGProcessor = SimplifiedJPEGProcessor;
}