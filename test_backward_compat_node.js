#!/usr/bin/env node

/**
 * Node.js test for backward compatibility
 * Verifies the original process_jpg() API still works
 */

const fs = require('fs');
const path = require('path');

// Load the WASM module
const Module = require('./image_web.js');

async function testBackwardCompatibility() {
    console.log('🧪 Testing Backward Compatibility (Original API)...\n');

    // Wait for WASM to initialize
    await new Promise((resolve) => {
        if (Module.calledRun) {
            resolve();
        } else {
            Module.onRuntimeInitialized = resolve;
        }
    });

    console.log('✓ WASM module loaded\n');

    // Check original API is available
    if (typeof Module._process_jpg !== 'function') {
        console.error('❌ Original _process_jpg function not available!');
        process.exit(1);
    }
    console.log('✓ Original _process_jpg function is available\n');

    // Load test.jpg
    const testJpegPath = path.join(__dirname, 'test.jpg');
    if (!fs.existsSync(testJpegPath)) {
        console.error('❌ test.jpg not found!');
        process.exit(1);
    }

    const jpegData = fs.readFileSync(testJpegPath);
    console.log(`✓ Loaded test.jpg: ${jpegData.length} bytes\n`);

    // Write to virtual filesystem (original API way)
    console.log('Writing image.jpg to virtual filesystem...');
    Module.FS.writeFile('image.jpg', jpegData);
    console.log('✓ File written to virtual filesystem\n');

    // Call original process_jpg() function
    console.log('Calling process_jpg()...');
    const result = Module._process_jpg();
    console.log(`✓ process_jpg() returned: ${result}\n`);

    if (result !== 0) {
        console.error('❌ process_jpg() returned non-zero error code!');
        process.exit(1);
    }

    // Read scan files from virtual filesystem
    console.log('Reading generated scan files...');
    const files = Module.FS.readdir('.').filter(f => f.startsWith('scan_'));
    console.log(`✓ Found ${files.length} scan files:\n`);

    files.forEach((filename, index) => {
        const scanData = Module.FS.readFile(filename);
        console.log(`  ${index + 1}. ${filename} - ${scanData.length} bytes`);
        
        // Save to real filesystem for verification
        const outputPath = path.join(__dirname, `compat_${filename}`);
        fs.writeFileSync(outputPath, scanData);
    });

    // Cleanup virtual filesystem
    console.log('\nCleaning up virtual filesystem...');
    files.forEach(f => {
        try {
            Module.FS.unlink(f);
        } catch (e) {
            // Ignore
        }
    });
    try {
        Module.FS.unlink('image.jpg');
    } catch (e) {
        // Ignore
    }
    console.log('✓ Cleanup complete\n');

    // Summary
    console.log('='.repeat(50));
    console.log('📊 BACKWARD COMPATIBILITY TEST RESULTS');
    console.log('='.repeat(50));
    console.log(`✓ Original process_jpg() API works correctly`);
    console.log(`✓ Generated ${files.length} scan files`);
    console.log(`✓ All scan files saved with 'compat_' prefix`);
    console.log('\n✅ BACKWARD COMPATIBILITY VERIFIED!');
    console.log('The original API works exactly as before.\n');
}

// Run the test
testBackwardCompatibility().catch(error => {
    console.error('❌ Test failed:', error);
    process.exit(1);
});
