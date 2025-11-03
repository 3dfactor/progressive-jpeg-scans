#include <stddef.h>
#include <stdint.h>

// Simple test function to verify memory access
int test_memory_access(const uint8_t *data, size_t data_size) {
    if (data == NULL || data_size < 2) {
        return -1; // Invalid parameters
    }
    
    // Check first two bytes
    if (data[0] != 0xFF || data[1] != 0xD8) {
        return -2; // Invalid JPEG data
    }
    
    return 0; // Success
}

// Main function that just calls test_memory_access
int process_jpeg_data(const uint8_t *data, size_t data_size,
                     uint8_t **output_data, size_t *output_size) {
    return test_memory_access(data, data_size);
}