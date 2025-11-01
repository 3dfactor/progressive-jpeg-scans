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
   * @param {string} jsPath - Path to the JS file (default: 'jsk_web_standalone.js')
   * @returns {Promise<boolean>} true if loading succeeded
   */
  async load(jsPath = 'jsk_web_standalone.js') {
    if (this.isLoaded) {
      return true;
    }

    try {
      // Check for WebAssembly support
      if (typeof WebAssembly === 'undefined') {
        throw new Error('WebAssembly is not supported in this environment');
      }

      // Load the modularized WASM module differently for browser vs Node.js
      if (typeof window !== 'undefined') {
        // Browser: Load script tag and wait for global
        await this._loadScript(jsPath);
        this.wasmModule = await window.StandaloneJpegProcessor();
      } else {
        // Node.js: Use dynamic import
        const { default: initModule } = await import(jsPath);
        this.wasmModule = await initModule();
      }
      
      // Get the C-wrapped functions
      this.exports = {
        init_jpeg_stream: this.wasmModule.cwrap('init_jpeg_stream', 'number', []),
        process_jpeg_stream: this.wasmModule.cwrap('process_jpeg_stream', 'number', ['number', 'number']),
        get_jpeg_data_size: this.wasmModule.cwrap('get_jpeg_data_size', 'number', []),
        cleanup_jpeg_stream: this.wasmModule.cwrap('cleanup_jpeg_stream', null, []),
        _malloc: this.wasmModule._malloc,
        _free: this.wasmModule._free
      };

      // Set up memory reference after module is ready
      this.memory = this.wasmModule.HEAPU8.buffer;

      this.isLoaded = true;
      console.log('✓ Standalone WASM module loaded successfully');
      return true;

    } catch (error) {
      console.error('✗ Failed to load standalone WASM module:', error);
      return false;
    }
  }

  /**
   * Load a script dynamically and wait for it to load
   * @param {string} src - Script source path
   * @private
   */
  _loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`Failed to load script: ${src}`));
      document.head.appendChild(script);
    });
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
      const result = this.exports.init_jpeg_stream();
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
    
    const wasmMemory = new Uint8Array(this.memory);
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
    
    const wasmMemory = new Uint8Array(this.memory);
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
      const scanLevel = this.exports.process_jpeg_stream(dataPtr, dataArray.length);

      // Handle error codes (negative values)
      if (scanLevel < 0) {
        console.error('Error processing chunk:', this.getErrorMessage(scanLevel));
        return null;
      }

      // If we have a new complete scan, retrieve it
      if (scanLevel > this.currentScanLevel) {
        this.currentScanLevel = scanLevel;
        
        // Get the JPEG data
        const jpegDataPtr = this.wasmModule._get_jpeg_data();
        const jpegDataSize = this.exports.get_jpeg_data_size();
        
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
        this.exports.cleanup_jpeg_stream();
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
    if (!this.wasmModule) {
      return { error: 'Module not initialized' };
    }

    const buffer = this.wasmModule.HEAPU8.buffer;
    return {
       currentPages: buffer.byteLength / 65536, // 64KB pages
       currentBytes: buffer.byteLength,
       maxPages: 2048,
       maxBytes: 2048 * 65536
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