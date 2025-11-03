#include <stddef.h>
#include <stdint.h>

// Simple test function that returns the first byte
int get_first_byte(const uint8_t *data, size_t data_size) {
    if (data == NULL || data_size == 0) {
        return -1; // Invalid parameters
    }
    
    return (int)data[0]; // Return first byte
}

// Main function that just calls get_first_byte
int process_jpeg_data(const uint8_t *data, size_t data_size,
                     uint8_t **output_data, size_t *output_size) {
    return get_first_byte(data, data_size);
}