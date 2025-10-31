#!/usr/bin/env node

/**
 * Node.js test script for streaming API
 * Tests the streaming API with test.jpg file
 */

const fs = require('fs');
const path = require('path');

// Load the WASM module
const Module = require('./image_web.js');

async function testStreamingAPI() {
    console.log('🧪 Testing JPEG Streaming API with test.jpg...\n');

    // Wait for WASM to initialize
    await new Promise((resolve) => {
        if (Module.calledRun) {
            resolve();
        } else {
            Module.onRuntimeInitialized = resolve;
        }
    });

    console.log('✓ WASM module loaded\n');

    // Check that all functions are available
    const requiredFunctions = [
        '_init_jpeg_stream',
        '_process_jpeg_stream',
        '_get_jpeg_data',
        '_get_jpeg_data_size',
        '_cleanup_jpeg_stream',
        '_malloc',
        '_free'
    ];

    console.log('Checking exported functions:');
    let allFunctionsAvailable = true;
    for (const funcName of requiredFunctions) {
        const available = typeof Module[funcName] === 'function';
        console.log(`  ${available ? '✓' : '✗'} ${funcName}`);
        if (!available) allFunctionsAvailable = false;
    }
    console.log();

    if (!allFunctionsAvailable) {
        console.error('❌ Not all required functions are exported!');
        process.exit(1);
    }

    // Load test.jpg
    const testJpegPath = path.join(__dirname, 'test.jpg');
    if (!fs.existsSync(testJpegPath)) {
        console.error('❌ test.jpg not found!');
        process.exit(1);
    }

    const jpegData = fs.readFileSync(testJpegPath);
    console.log(`✓ Loaded test.jpg: ${jpegData.length} bytes\n`);

    // Initialize streaming session
    console.log('Initializing streaming session...');
    const initResult = Module._init_jpeg_stream();
    if (initResult !== 0) {
        console.error(`❌ init_jpeg_stream() failed with code ${initResult}`);
        process.exit(1);
    }
    console.log('✓ Streaming session initialized\n');

    // Process the JPEG in chunks
    const chunkSize = 8192; // 8KB chunks
    let offset = 0;
    let scanCount = 0;
    let lastScanLevel = 0;

    console.log(`Processing JPEG in ${chunkSize} byte chunks...\n`);

    while (offset < jpegData.length) {
        const chunkEnd = Math.min(offset + chunkSize, jpegData.length);
        const chunk = jpegData.slice(offset, chunkEnd);

        // Allocate memory for chunk
        const dataPtr = Module._malloc(chunk.length);
        Module.HEAPU8.set(chunk, dataPtr);

        // Process chunk
        const scanLevel = Module._process_jpeg_stream(dataPtr, chunk.length);

        // Free memory
        Module._free(dataPtr);

        // Check result
        if (scanLevel < 0) {
            console.error(`❌ Error processing chunk at offset ${offset}: error code ${scanLevel}`);
            Module._cleanup_jpeg_stream();
            process.exit(1);
        }

        if (scanLevel > lastScanLevel) {
            lastScanLevel = scanLevel;
            scanCount++;

            // Get the output JPEG data
            const jpegDataPtr = Module._get_jpeg_data();
            const jpegDataSize = Module._get_jpeg_data_size();

            if (jpegDataPtr && jpegDataSize > 0) {
                // Copy the JPEG data
                const outputJpeg = new Uint8Array(Module.HEAPU8.buffer, jpegDataPtr, jpegDataSize);
                
                // Verify it's a valid JPEG
                const hasSOI = outputJpeg[0] === 0xFF && outputJpeg[1] === 0xD8;
                const hasEOI = outputJpeg[jpegDataSize - 2] === 0xFF && outputJpeg[jpegDataSize - 1] === 0xD9;

                console.log(`✓ Scan ${scanLevel} detected at offset ${offset}`);
                console.log(`  - Output size: ${jpegDataSize} bytes`);
                console.log(`  - Has SOI marker: ${hasSOI ? '✓' : '✗'}`);
                console.log(`  - Has EOI marker: ${hasEOI ? '✓' : '✗'}`);

                // Save the scan to a file
                const outputPath = path.join(__dirname, `test_scan_${scanLevel.toString().padStart(3, '0')}.jpg`);
                fs.writeFileSync(outputPath, outputJpeg);
                console.log(`  - Saved to: ${path.basename(outputPath)}\n`);
            }
        }

        offset = chunkEnd;
    }

    // Cleanup
    Module._cleanup_jpeg_stream();
    console.log('✓ Streaming session cleaned up\n');

    // Summary
    console.log('='.repeat(50));
    console.log('📊 SUMMARY');
    console.log('='.repeat(50));
    console.log(`Total file size: ${jpegData.length} bytes`);
    console.log(`Chunk size: ${chunkSize} bytes`);
    console.log(`Total chunks: ${Math.ceil(jpegData.length / chunkSize)}`);
    console.log(`Scans detected: ${scanCount}`);
    console.log(`Highest scan level: ${lastScanLevel}`);

    if (scanCount > 0) {
        console.log('\n✅ STREAMING API TEST PASSED!');
        console.log(`Generated ${scanCount} scan file(s) from streaming data.`);
    } else {
        console.log('\n⚠️  No scans detected (may be baseline JPEG)');
    }
}

// Run the test
testStreamingAPI().catch(error => {
    console.error('❌ Test failed:', error);
    process.exit(1);
});
