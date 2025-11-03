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
    this.jsMalloc = null; // JavaScript-side malloc
    this.jsFree = null; // JavaScript-side free
  }

  /**
   * Load WebAssembly module
   */
  async load() {
    if (this.isLoaded) {
      return;
    }

    try {
      // For Node.js environment
      if (typeof window === 'undefined') {
        // Set up Module for Node.js
        global.Module = {
          locateFile: (path) => path,
          wasmBinary: require('fs').readFileSync('./jsk_web_simplified.wasm')
        };
        
        // Load the module
        const Module = require('./jsk_web_simplified.js');
        
        // Wait for Module to be ready
        await new Promise((resolve) => {
          if (Module.calledRun) {
            resolve();
          } else {
            Module.onRuntimeInitialized = resolve;
          }
        });
        
        this.exports = Module;
        this.memory = Module.memory;
        this.wasmModule = Module.instance;
      } else {
        // Browser environment - load script first
        const script = document.createElement('script');
        script.src = 'jsk_web_simplified.js';
        
        await new Promise((resolve, reject) => {
          script.onload = resolve;
          script.onerror = () => reject(new Error('Failed to load WASM loader'));
          document.head.appendChild(script);
        });

        // Wait for Module to be ready
        await new Promise((resolve) => {
          if (typeof Module !== 'undefined' && Module.calledRun) {
            resolve();
          } else {
            const originalOnRuntimeInitialized = Module?.onRuntimeInitialized;
            Module = Module || {};
            Module.onRuntimeInitialized = () => {
              if (originalOnRuntimeInitialized) originalOnRuntimeInitialized();
              resolve();
            };
          }
        });

        // Get exports from the loaded Module
        this.exports = Module;
        this.memory = Module.memory;
        this.wasmModule = Module.instance;
      }

      this.isLoaded = true;

      // Initialize stack pointer for output parameters
      this.stackOffset = 0;

    } catch (error) {
      throw new Error(`Failed to load WASM module: ${error.message}`);
    }
  }

  /**
   * Allocate memory in WASM for data using Emscripten's malloc
   */
  _allocateInWasm(dataArray) {
    const dataSize = dataArray.length;
    const dataPtr = this.exports._malloc(dataSize);
    
    if (dataPtr === 0) {
      throw new Error('Memory allocation failed in WASM');
    }

    // Copy data to Emscripten heap
    this.exports.HEAPU8.set(dataArray, dataPtr);

    return dataPtr;
  }

  /**
   * Allocate space for output parameters using Emscripten's malloc
   */
  _allocateOutputParams() {
    const outputDataPtr = this.exports._malloc(4); // pointer to pointer
    const outputSizePtr = this.exports._malloc(4); // pointer to size
    
    if (outputDataPtr === 0 || outputSizePtr === 0) {
      throw new Error('Memory allocation failed for output parameters');
    }
    
    return { outputDataPtr, outputSizePtr };
  }

  /**
   * Get 32-bit value from Emscripten heap
   */
  _getUint32(offset) {
    return this.exports.getValue(offset, 'i32');
  }

  /**
   * Get result data from Emscripten heap
   */
  _getResultData(ptr, size) {
    if (ptr === 0 || size === 0) {
      return null;
    }

    const result = new Uint8Array(size);
    result.set(this.exports.HEAPU8.subarray(ptr, ptr + size));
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
    let outputParams = null;

    try {
      // Allocate space for input data
      dataPtr = this._allocateInWasm(dataArray);
      
      // Allocate space for output parameters
      outputParams = this._allocateOutputParams();

      // Call the WASM function
      const scanLevel = this.exports._process_jpeg_data(
        dataPtr,
        dataArray.length,
        outputParams.outputDataPtr,
        outputParams.outputSizePtr
      );

      // Handle error codes
      if (scanLevel < 0) {
        const errorMessage = this._getErrorMessage(scanLevel);
        throw new Error(`JPEG processing failed: ${errorMessage}`);
      }

      // Get the pointers to the output data and size
      const resultDataPtrPtr = this._getUint32(outputParams.outputDataPtr);
      const resultSizePtr = this._getUint32(outputParams.outputSizePtr);
      
      // Get the actual output data and size
      const resultDataPtr = this._getUint32(resultDataPtrPtr);
      const resultDataSize = this._getUint32(resultSizePtr);

      let jpegData = null;
      if (scanLevel > 0 && resultDataPtr !== 0 && resultDataSize > 0) {
        jpegData = this._getResultData(resultDataPtr, resultDataSize);
        
        // Free the allocated result data
        this.exports._free(resultDataPtr);
      }

      return {
        scanLevel: scanLevel,
        jpegData: jpegData
      };

    } finally {
      // Clean up allocated memory
      if (dataPtr !== 0) this.exports._free(dataPtr);
      if (outputParams) {
        this.exports._free(outputParams.outputDataPtr);
        this.exports._free(outputParams.outputSizePtr);
      }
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