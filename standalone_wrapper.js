/**
 * Standalone WebAssembly JPEG Processor
 * 
 * This module provides a direct WebAssembly interface for JPEG streaming processing
 * without requiring Emscripten's JavaScript runtime dependencies.
 * 
 * Error Codes:
 * -1: Invalid JPEG data
 * -2: Premature end of file
 * -3: Invalid JPEG marker
 * -4: Memory allocation failed
 * -5: Stream not initialized
 * -6: Buffer too small
 */

/**
 * @typedef {Object} ProcessChunkResult
 * @property {number} scanLevel - The detected scan level
 * @property {Uint8Array} jpegData - The JPEG data for this scan
 * @property {string} dataURL - Base64 data URL for display
 */

class StandaloneJPEGProcessor {
  constructor() {
    this.wasmModule = null;
    this.memory = null;
    this.exports = null;
    this.isInitialized = false;
    this.currentScanLevel = 0;
    this.isLoaded = false;
  }

  /**
   * Load the WebAssembly module
   * @param {string} wasmPath - Path to the WASM file (default: 'jsk_web_standalone.wasm')
   * @returns {Promise<boolean>} true if loading succeeded
   */
  async load(wasmPath = 'jsk_web_standalone.wasm') {
    if (this.isLoaded) {
      return true;
    }

    try {
      // Check for WebAssembly support
      if (typeof WebAssembly === 'undefined') {
        throw new Error('WebAssembly is not supported in this environment');
      }

      // Create WebAssembly memory
      this.memory = new WebAssembly.Memory({ 
        initial: 256, // 16MB in 64KB pages
        maximum: 2048 // 128MB max
      });

      // Fetch and instantiate WASM
      const response = await fetch(wasmPath);
      if (!response.ok) {
        throw new Error(`Failed to fetch WASM file: ${response.status} ${response.statusText}`);
      }

      const wasmBytes = await response.arrayBuffer();
      
      const importObject = {
        env: {
          memory: this.memory,
          abort: () => { 
            throw new Error('WASM abort called'); 
          },
          emscripten_resize_heap: () => {
            // Handle memory growth requests
            return 0; // Indicate failure for now, could implement growth logic
          }
        }
      };

      const result = await WebAssembly.instantiate(wasmBytes, importObject);
      this.wasmModule = result.instance;
      this.exports = this.wasmModule.exports;

      // Validate required exports
      const requiredExports = [
        '_init_jpeg_stream',
        '_process_jpeg_stream', 
        '_get_jpeg_data',
        '_get_jpeg_data_size',
        '_cleanup_jpeg_stream',
        '_malloc',
        '_free'
      ];

      for (const exportName of requiredExports) {
        if (typeof this.exports[exportName] !== 'function') {
          throw new Error(`Required export '${exportName}' not found in WASM module`);
        }
      }

      this.isLoaded = true;
      console.log('Standalone WASM module loaded successfully');
      return true;

    } catch (error) {
      console.error('Failed to load standalone WASM module:', error);
      throw error;
    }
  }

  /**
   * Initialize a new streaming session
   * @returns {boolean} true if initialization succeeded
   */
  init() {
    if (!this.isLoaded) {
      throw new Error('WASM module not loaded. Call load() first.');
    }

    try {
      const result = this.exports._init_jpeg_stream();
      this.isInitialized = result === 0;
      this.currentScanLevel = 0;
      return this.isInitialized;
    } catch (error) {
      console.error('Failed to initialize JPEG stream:', error);
      return false;
    }
  }

  /**
   * Allocate data in WASM memory and copy data to it
   * @param {Uint8Array} dataArray - The data to allocate and copy
   * @returns {number} Pointer to allocated memory
   * @private
   */
  _allocateData(dataArray) {
    const ptr = this.exports._malloc(dataArray.length);
    if (ptr === 0) {
      throw new Error('Memory allocation failed');
    }
    
    const wasmMemory = new Uint8Array(this.memory.buffer);
    wasmMemory.set(dataArray, ptr);
    
    return ptr;
  }

  /**
   * Free allocated memory
   * @param {number} ptr - Pointer to memory to free
   * @private
   */
  _freeData(ptr) {
    if (ptr !== 0) {
      this.exports._free(ptr);
    }
  }

  /**
   * Get result data from WASM memory
   * @param {number} ptr - Pointer to data
   * @param {number} size - Size of data
   * @returns {Uint8Array} Copy of the data
   * @private
   */
  _getResultData(ptr, size) {
    if (ptr === 0 || size <= 0) {
      return new Uint8Array(0);
    }
    
    const wasmMemory = new Uint8Array(this.memory.buffer);
    return new Uint8Array(wasmMemory.subarray(ptr, ptr + size));
  }

  /**
   * Process a chunk of JPEG data
   * @param {Uint8Array|ArrayBuffer} data - The data chunk to process
   * @returns {ProcessChunkResult|null} Object with scan information if a new scan is available, null otherwise
   */
  processChunk(data) {
    if (!this.isInitialized) {
      console.error('Stream not initialized. Call init() first.');
      return null;
    }

    if (!this.isLoaded) {
      console.error('WASM module not loaded. Call load() first.');
      return null;
    }

    // Convert to Uint8Array if needed
    const dataArray = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
    
    if (!dataArray || dataArray.length === 0) {
      console.error('Invalid data: empty or null');
      return null;
    }

    let dataPtr = 0;
    try {
      // Allocate memory and copy data
      dataPtr = this._allocateData(dataArray);

      // Process the chunk
      const scanLevel = this.exports._process_jpeg_stream(dataPtr, dataArray.length);

      // Handle error codes (negative values)
      if (scanLevel < 0) {
        console.error('Error processing chunk:', this.getErrorMessage(scanLevel));
        return null;
      }

      // If we have a new complete scan, retrieve it
      if (scanLevel > this.currentScanLevel) {
        this.currentScanLevel = scanLevel;
        
        // Get the JPEG data
        const jpegDataPtr = this.exports._get_jpeg_data();
        const jpegDataSize = this.exports._get_jpeg_data_size();
        
        if (jpegDataPtr && jpegDataSize > 0) {
          // Copy the data from WASM memory
          const jpegData = this._getResultData(jpegDataPtr, jpegDataSize);
          
          return {
            scanLevel: scanLevel,
            jpegData: jpegData,
            dataURL: this.jpegToDataURL(jpegData)
          };
        }
      }

      return null;
    } catch (error) {
      console.error('Error in processChunk:', error);
      return null;
    } finally {
      // Always free the input data, even if an error occurred
      if (dataPtr !== 0) {
        this._freeData(dataPtr);
      }
    }
  }

  /**
   * Convert JPEG data to data URL for display
   * @param {Uint8Array} jpegData - The JPEG data
   * @returns {string} Data URL
   */
  jpegToDataURL(jpegData) {
    try {
      const imageString = jpegData.reduce((data, byte) => {
        return data + String.fromCharCode(byte);
      }, '');
      const base64 = btoa(imageString);
      return `data:image/jpeg;base64,${base64}`;
    } catch (error) {
      console.error('Error converting JPEG to data URL:', error);
      return '';
    }
  }

  /**
   * Get error message for error code
   * @param {number} errorCode - The error code
   * @returns {string} Human-readable error message
   */
  getErrorMessage(errorCode) {
    const errorMessages = {
      '-1': 'Invalid JPEG data',
      '-2': 'Premature end of file',
      '-3': 'Invalid JPEG marker',
      '-4': 'Memory allocation failed',
      '-5': 'Stream not initialized',
      '-6': 'Buffer too small'
    };
    return errorMessages[errorCode.toString()] || `Unknown error (${errorCode})`;
  }

  /**
   * Clean up the streaming session
   */
  cleanup() {
    if (this.isInitialized && this.exports) {
      try {
        this.exports._cleanup_jpeg_stream();
      } catch (error) {
        console.error('Error during cleanup:', error);
      }
      this.isInitialized = false;
      this.currentScanLevel = 0;
    }
  }

  /**
   * Get the current scan level
   * @returns {number} Current scan level
   */
  getCurrentScanLevel() {
    return this.currentScanLevel;
  }

  /**
   * Check if the processor is loaded and ready
   * @returns {boolean} true if ready
   */
  isReady() {
    return this.isLoaded && this.isInitialized;
  }

  /**
   * Get memory usage statistics
   * @returns {Object} Memory usage info
   */
  getMemoryInfo() {
    if (!this.memory) {
      return { error: 'Memory not initialized' };
    }

    return {
      currentPages: this.memory.buffer.byteLength / 65536, // 64KB pages
      currentBytes: this.memory.buffer.byteLength,
      maxPages: this.memory.maximum || 2048,
      maxBytes: (this.memory.maximum || 2048) * 65536
    };
  }
}

// Export for use in modules or make globally available
if (typeof module !== 'undefined' && module.exports) {
  module.exports = StandaloneJPEGProcessor;
} else if (typeof window !== 'undefined') {
  window.StandaloneJPEGProcessor = StandaloneJPEGProcessor;
} else if (typeof self !== 'undefined') {
  self.StandaloneJPEGProcessor = StandaloneJPEGProcessor;
}