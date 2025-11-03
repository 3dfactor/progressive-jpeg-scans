#!/usr/bin/env node

/**
 * Node.js test for simplified JPEG API
 */

const fs = require('fs');
const path = require('path');

// Mock browser environment for the wrapper
global.window = {};
global.fetch = async (url) => {
    const filePath = path.join(__dirname, url);
    const buffer = fs.readFileSync(filePath);
    return {
        ok: true,
        status: 200,
        arrayBuffer: async () => buffer.buffer
    };
};

// Load the simplified wrapper
const SimplifiedJPEGProcessor = require('./simplified_wrapper.js');

// Mock browser environment for Node.js
global.window = {};
global.document = {
  createElement: () => ({
    onload: null,
    onerror: null,
    src: ''
  }),
  head: {
    appendChild: () => {}
  }
};

async function testFile(filename) {
    console.log(`\nTesting ${filename}...`);
    
    try {
        // Read file
        const filePath = path.join(__dirname, filename);
        if (!fs.existsSync(filePath)) {
            console.log(`  ⚠️  File not found: ${filename}`);
            return { success: false, error: 'File not found' };
        }
        
        const fileBuffer = fs.readFileSync(filePath);
        console.log(`  📁 File size: ${fileBuffer.length} bytes`);
        
        // Process with simplified API
        const result = await processor.processJpeg(fileBuffer);
        
        console.log(`  ✅ Processing successful`);
        console.log(`  📊 Scan level: ${result.scanLevel}`);
        
        if (result.jpegData) {
            console.log(`  📤 Output size: ${result.jpegData.length} bytes`);
            
            // Save output file
            const outputFilename = `simplified_scan_${result.scanLevel}_${filename}`;
            fs.writeFileSync(outputFilename, Buffer.from(result.jpegData));
            console.log(`  💾 Saved as: ${outputFilename}`);
        } else {
            console.log(`  ⚠️  No complete scans found`);
        }
        
        return { success: true, scanLevel: result.scanLevel, outputSize: result.jpegData ? result.jpegData.length : 0 };
        
    } catch (error) {
        console.log(`  ❌ Error: ${error.message}`);
        return { success: false, error: error.message };
    }
}

async function runTests() {
    console.log('🚀 Starting Simplified JPEG API Tests');
    console.log('=====================================');
    
    try {
        // Initialize processor
        console.log('\n📦 Loading WASM module...');
        processor = new SimplifiedJPEGProcessor();
        await processor.load();
        console.log('✅ WASM module loaded successfully');
        
        // Test files
        const testFiles = [
            'test_scan_001.jpg',
            'test_scan_002.jpg',
            'test_scan_004.jpg',
            'test_scan_006.jpg',
            'test_scan_007.jpg',
            'test_scan_010.jpg',
            'test_scan_011.jpg'
        ];
        
        let successCount = 0;
        let totalTests = testFiles.length;
        const results = [];
        
        for (const filename of testFiles) {
            const result = await testFile(filename);
            results.push({ filename, ...result });
            if (result.success) successCount++;
        }
        
        // Summary
        console.log('\n📊 Test Results Summary');
        console.log('========================');
        console.log(`Total tests: ${totalTests}`);
        console.log(`Successful: ${successCount}`);
        console.log(`Failed: ${totalTests - successCount}`);
        console.log(`Success rate: ${Math.round((successCount / totalTests) * 100)}%`);
        
        // Detailed results
        console.log('\n📋 Detailed Results:');
        results.forEach(result => {
            const status = result.success ? '✅' : '❌';
            const scanInfo = result.success ? ` (scan ${result.scanLevel}, ${result.outputSize} bytes)` : '';
            console.log(`${status} ${result.filename}${scanInfo}`);
        });
        
        // Error summary
        const failures = results.filter(r => !r.success);
        if (failures.length > 0) {
            console.log('\n❌ Failed Tests:');
            failures.forEach(result => {
                console.log(`  ${result.filename}: ${result.error}`);
            });
        }
        
    } catch (error) {
        console.error('\n💥 Fatal error:', error.message);
        process.exit(1);
    }
}

// Run tests if called directly
if (require.main === module) {
    runTests();
}

module.exports = { testFile, runTests };