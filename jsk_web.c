/*
 * jsk.c
 *
 * Copyright (C) 2013, Frederic Kayser.
 * Modified for WASM export by Karl Thibault, 2019.
 */


#include <stdio.h>
#include <stddef.h>
#include <stdlib.h>
#include <ctype.h>
#include <stdint.h>
#include <string.h>

#include <fcntl.h>
#include <sys/types.h>
#include <sys/stat.h>

#ifdef WIN32
#  include <io.h>
#endif

#define errorxt(msg)  (fprintf(stderr, "%s\n", msg), exit(1))
#define jsk_version "0.1 (24 Sept. 2013)"

/*
 * JPEG markers consist of one or more 0xFF bytes, followed by a marker
 * code (which is not 0xFF).
 */

#define M_PAD   0x00   /* Padding byte used when 0xFF is found in compressed data */
#define M_RST0  0xD0   /* Restart Markers 0-7, related to DRI */
#define M_RST1  0xD1
#define M_RST2  0xD2
#define M_RST3  0xD3
#define M_RST4  0xD4
#define M_RST5  0xD5
#define M_RST6  0xD6
#define M_RST7  0xD7
#define M_SOI   0xD8   /* Start of Image */
#define M_EOI   0xD9   /* End of Image */
#define M_SOS   0xDA   /* Start of Scan (size is not known) */
#define M_DRI   0xDD   /* Define Restart Interval */

#define local static   /* for local function definitions */

/* These are global variables, this is baaaad !!! */
uint8_t *jpg_buff;
size_t size, cur_pos;

/* JPEG parsing context for both file and streaming operations */
typedef struct {
    uint8_t *buffer;
    size_t buffer_size;
    size_t current_pos;
    int error_code;
} jpeg_parse_context_t;

/* Streaming state management */
typedef struct {
    uint8_t *stream_buffer;
    size_t stream_size;
    size_t stream_capacity;
    size_t stream_pos;
    int scan_count;
    int last_complete_scan;
    int is_initialized;
    uint8_t *output_buffer;
    size_t output_size;
} jpeg_stream_state_t;

static jpeg_stream_state_t stream_state = {0};

/* Error codes for streaming API */
#define JPEG_SUCCESS 0
#define JPEG_ERROR_INVALID_DATA -1
#define JPEG_ERROR_PREMATURE_EOF -2
#define JPEG_ERROR_INVALID_MARKER -3
#define JPEG_ERROR_MEMORY_ALLOCATION -4
#define JPEG_ERROR_NOT_INITIALIZED -5
#define JPEG_ERROR_BUFFER_TOO_SMALL -6

/* Streaming API constants */
#define INITIAL_BUFFER_SIZE (64 * 1024)  // 64KB initial buffer
#define MAX_BUFFER_SIZE (10 * 1024 * 1024)  // 10MB max buffer

/* Memory management functions for streaming */
static int ensure_buffer_capacity(jpeg_stream_state_t* state, size_t required_size) {
    if (required_size <= state->stream_capacity) {
        return JPEG_SUCCESS;
    }
    
    // Calculate new size (double until sufficient)
    size_t new_size = state->stream_capacity * 2;
    while (new_size < required_size && new_size < MAX_BUFFER_SIZE) {
        new_size *= 2;
    }
    
    if (new_size > MAX_BUFFER_SIZE) {
        return JPEG_ERROR_BUFFER_TOO_SMALL;
    }
    
    uint8_t* new_buffer = realloc(state->stream_buffer, new_size);
    if (new_buffer == NULL) {
        return JPEG_ERROR_MEMORY_ALLOCATION;
    }
    
    state->stream_buffer = new_buffer;
    state->stream_capacity = new_size;
    return JPEG_SUCCESS;
}

static int init_stream_state(jpeg_stream_state_t* state) {
    if (state == NULL) {
        return JPEG_ERROR_INVALID_DATA;
    }
    
    state->stream_buffer = malloc(INITIAL_BUFFER_SIZE);
    if (state->stream_buffer == NULL) {
        return JPEG_ERROR_MEMORY_ALLOCATION;
    }
    
    state->stream_size = 0;
    state->stream_capacity = INITIAL_BUFFER_SIZE;
    state->stream_pos = 0;
    state->scan_count = 0;
    state->last_complete_scan = 0;
    state->is_initialized = 1;
    state->output_buffer = NULL;
    state->output_size = 0;
    
    return JPEG_SUCCESS;
}

static void cleanup_stream_state(jpeg_stream_state_t* state) {
    if (state == NULL) {
        return;
    }
    
    if (state->stream_buffer != NULL) {
        free(state->stream_buffer);
        state->stream_buffer = NULL;
    }
    
    if (state->output_buffer != NULL) {
        free(state->output_buffer);
        state->output_buffer = NULL;
    }
    
    state->stream_size = 0;
    state->stream_capacity = 0;
    state->stream_pos = 0;
    state->scan_count = 0;
    state->last_complete_scan = 0;
    state->is_initialized = 0;
    state->output_size = 0;
}

/* Context-aware parsing functions for streaming support */
static int read_two_context(jpeg_parse_context_t* ctx, uint16_t* result)
{
        if ((ctx->current_pos+1) < ctx->buffer_size) {
                uint16_t beammeup;
                beammeup = ctx->buffer[ctx->current_pos++] << 8;
                beammeup += ctx->buffer[ctx->current_pos++];
                *result = beammeup;
                return JPEG_SUCCESS;
        }
        return JPEG_ERROR_PREMATURE_EOF;
}

static int read_one_context(jpeg_parse_context_t* ctx, uint8_t* result)
{
        if (ctx->current_pos < ctx->buffer_size) {
                *result = (uint8_t)(ctx->buffer[ctx->current_pos++]);
                return JPEG_SUCCESS;
        }
        return JPEG_ERROR_PREMATURE_EOF;
}

static int next_marker_context(jpeg_parse_context_t* ctx, uint8_t* result)
{
        uint8_t c;
        int ret;

        /* Find 0xFF byte (marker head). */
        ret = read_one_context(ctx, &c);
        while (ret == JPEG_SUCCESS && c != 0xFF) {
                ret = read_one_context(ctx, &c);
        }
        if (ret != JPEG_SUCCESS) return ret;

        /* Get marker code, swallowing any duplicate FF bytes.
         * (extra FFs are legal as pad bytes)
         */
        do {
                ret = read_one_context(ctx, &c);
                if (ret != JPEG_SUCCESS) return ret;
        } while (c == 0xFF);

        *result = c;
        return JPEG_SUCCESS;
}

static int skip_marker_context(jpeg_parse_context_t* ctx)
{
        uint16_t length;
        int ret;

        /* Read the marker length */
        ret = read_two_context(ctx, &length);
        if (ret != JPEG_SUCCESS) return ret;

        /* Length includes itself, must be at least 2 */
        if (length < 2)
                return JPEG_ERROR_INVALID_MARKER;
        length -= 2;

        /* Skip length bytes */
        if (ctx->current_pos + length <= ctx->buffer_size) {
                ctx->current_pos += length;
                return JPEG_SUCCESS;
        }
        return JPEG_ERROR_PREMATURE_EOF;
}

static int skip_SOS_context(jpeg_parse_context_t* ctx)
{
        uint8_t c;
        int ret;

        /* Since the scan size is not known in advance it is parsed until we find a new marker */

        /* Find 0xFF bytes inside current scan, these could be internal markers */

        for (;;) {
                ret = read_one_context(ctx, &c);
                while (ret == JPEG_SUCCESS && c != 0xFF) {
                        ret = read_one_context(ctx, &c);
                }
                if (ret != JPEG_SUCCESS) return ret;

                do {
                        ret = read_one_context(ctx, &c);
                        if (ret != JPEG_SUCCESS) return ret;
                } while (c == 0xFF);

                switch (c) {
                case M_PAD:  break;/* 0xFF was part of the compressed stream and was 0x00 padded*/
                case M_RST0:  c = 0; break;/* Swallow eventual Restart Markers */
                case M_RST1:  c = 0; break;
                case M_RST2:  c = 0; break;
                case M_RST3:  c = 0; break;
                case M_RST4:  c = 0; break;
                case M_RST5:  c = 0; break;
                case M_RST6:  c = 0; break;
                case M_RST7:  c = 0; break;
                default:  break;
                }
                if (c!=0) {      /* The end of the current scan has been reached */
                        ctx->current_pos -= 2; /* Rollback for next_marker */
                        break;   /* Leave the loop */
                }
        }
        return JPEG_SUCCESS;
}

/* Legacy functions for backward compatibility - use global variables */
static uint16_t read_two (void)
{
        uint16_t result;
        jpeg_parse_context_t ctx = {jpg_buff, size, cur_pos, 0};
        if (read_two_context(&ctx, &result) != JPEG_SUCCESS)
                errorxt("Premature EOF in JPEG file");
        cur_pos = ctx.current_pos;
        return result;
}

static uint8_t read_one (void)
{
        uint8_t result;
        jpeg_parse_context_t ctx = {jpg_buff, size, cur_pos, 0};
        if (read_one_context(&ctx, &result) != JPEG_SUCCESS)
                errorxt("Premature EOF in JPEG file");
        cur_pos = ctx.current_pos;
        return result;
}

static uint8_t next_marker (void)
{
        uint8_t result;
        jpeg_parse_context_t ctx = {jpg_buff, size, cur_pos, 0};
        if (next_marker_context(&ctx, &result) != JPEG_SUCCESS)
                errorxt("Premature EOF in JPEG file");
        cur_pos = ctx.current_pos;
        return result;
}

static void skip_marker (void)
{
        jpeg_parse_context_t ctx = {jpg_buff, size, cur_pos, 0};
        int ret = skip_marker_context(&ctx);
        if (ret != JPEG_SUCCESS)
                errorxt("Erroneous JPEG marker length");
        cur_pos = ctx.current_pos;
}

static void skip_SOS (void)
{
        jpeg_parse_context_t ctx = {jpg_buff, size, cur_pos, 0};
        int ret = skip_SOS_context(&ctx);
        if (ret != JPEG_SUCCESS)
                errorxt("Erroneous JPEG scan data");
        cur_pos = ctx.current_pos;
}

/* Public streaming API functions */

/**
 * Initialize a new JPEG streaming session
 * Returns: JPEG_SUCCESS (0) on success, error code otherwise
 */
int init_jpeg_stream(void) {
	// Clean up any existing session first
	if (stream_state.is_initialized) {
		cleanup_stream_state(&stream_state);
	}
	
	return init_stream_state(&stream_state);
}

/**
 * Process a chunk of JPEG data incrementally
 * data: pointer to incoming data chunk
 * data_size: size of the data chunk
 * Returns: scan level (0 if no complete scan detected, >0 for scan number)
 *          negative value on error
 */
int process_jpeg_stream(uint8_t* data, size_t data_size) {
	if (!stream_state.is_initialized) {
		return JPEG_ERROR_NOT_INITIALIZED;
	}
	
	if (data == NULL || data_size == 0) {
		return JPEG_ERROR_INVALID_DATA;
	}
	
	// Ensure buffer has capacity for new data
	size_t required_size = stream_state.stream_size + data_size;
	int ret = ensure_buffer_capacity(&stream_state, required_size);
	if (ret != JPEG_SUCCESS) {
		return ret;
	}
	
	// Append new data to buffer
	memcpy(stream_state.stream_buffer + stream_state.stream_size, data, data_size);
	stream_state.stream_size += data_size;
	
	// Parse the accumulated data to detect complete scans
	jpeg_parse_context_t ctx = {
		stream_state.stream_buffer,
		stream_state.stream_size,
		stream_state.stream_pos,
		0
	};
	
	// Check for SOI marker if we haven't seen it yet
	if (stream_state.stream_pos == 0) {
		uint16_t soi_marker;
		ret = read_two_context(&ctx, &soi_marker);
		if (ret == JPEG_ERROR_PREMATURE_EOF) {
			// Not enough data yet, wait for more
			return 0;
		}
		if (ret != JPEG_SUCCESS || soi_marker != 0xFFD8) {
			return JPEG_ERROR_INVALID_DATA;
		}
		stream_state.stream_pos = ctx.current_pos;
	}
	
	// Scan for markers and count complete scans
	int new_complete_scan = stream_state.last_complete_scan;
	uint8_t marker;
	
	ctx.current_pos = stream_state.stream_pos;
	
	while (ctx.current_pos < ctx.buffer_size) {
		size_t marker_start_pos = ctx.current_pos;
		ret = next_marker_context(&ctx, &marker);
		
		if (ret == JPEG_ERROR_PREMATURE_EOF) {
			// Not enough data for complete marker, wait for more
			break;
		}
		
		if (ret != JPEG_SUCCESS) {
			return ret;
		}
		
		if (marker == M_EOI) {
			// Found end of image - all scans are complete
			stream_state.stream_pos = ctx.current_pos;
			break;
		} else if (marker == M_SOS) {
			// Found start of scan
			size_t sos_start = marker_start_pos;
			ret = skip_SOS_context(&ctx);
			
			if (ret == JPEG_ERROR_PREMATURE_EOF) {
				// Scan is incomplete, wait for more data
				break;
			}
			
			if (ret != JPEG_SUCCESS) {
				return ret;
			}
			
			// We have a complete scan
			stream_state.scan_count++;
			new_complete_scan = stream_state.scan_count;
			stream_state.stream_pos = ctx.current_pos;
			
		} else {
			// Other marker - skip it
			ret = skip_marker_context(&ctx);
			
			if (ret == JPEG_ERROR_PREMATURE_EOF) {
				// Not enough data to skip this marker
				break;
			}
			
			if (ret != JPEG_SUCCESS) {
				return ret;
			}
			
			stream_state.stream_pos = ctx.current_pos;
		}
	}
	
	// If we found a new complete scan, generate output JPEG
	if (new_complete_scan > stream_state.last_complete_scan) {
		stream_state.last_complete_scan = new_complete_scan;
		
		// Allocate output buffer
		size_t output_needed = stream_state.stream_pos + 2; // +2 for EOI marker
		if (stream_state.output_buffer != NULL) {
			free(stream_state.output_buffer);
		}
		
		stream_state.output_buffer = malloc(output_needed);
		if (stream_state.output_buffer == NULL) {
			return JPEG_ERROR_MEMORY_ALLOCATION;
		}
		
		// Copy data up to current position
		memcpy(stream_state.output_buffer, stream_state.stream_buffer, stream_state.stream_pos);
		
		// Add EOI marker
		stream_state.output_buffer[stream_state.stream_pos] = 0xFF;
		stream_state.output_buffer[stream_state.stream_pos + 1] = 0xD9;
		stream_state.output_size = output_needed;
		
		return new_complete_scan;
	}
	
	return 0; // No new complete scan detected
}

/**
 * Get pointer to the generated JPEG data
 * Returns: pointer to output buffer (valid until next process call or cleanup)
 */
uint8_t* get_jpeg_data(void) {
	return stream_state.output_buffer;
}

/**
 * Get size of the generated JPEG data
 * Returns: size of output buffer in bytes
 */
size_t get_jpeg_data_size(void) {
	return stream_state.output_size;
}

/**
 * Clean up streaming session and free resources
 */
void cleanup_jpeg_stream(void) {
	cleanup_stream_state(&stream_state);
}

void usage(FILE *fpMsg)
{
	fprintf(fpMsg, "JSK, version %s by Frederic Kayser.\n", jsk_version);
	fprintf(fpMsg,
		"Splits a JPEG file in multiple scan_xxx.jpg files.\n"
		"Usage: jsk [-h] file.jpg\n"
		"Options:\n"
		"    -h  display this help message\n");
}

uint8_t process_jpg()
{
        struct stat sbuf;
        uint8_t marker;
        size_t data_io_size;
        char filename[] = "image.jpg";
        char out_name[] = "scan_000.jpg";
        uint8_t ffd9[2] = {0xFF, 0xD9};
        FILE *fp1;

        cur_pos = 0;

        if (lstat(filename, &sbuf)) {
                fprintf(stderr, "%s: does not exist!\n", filename);
                return 1;
        }
        if (S_ISDIR(sbuf.st_mode)) {
                fprintf(stderr, "%s: is a folder - ignored\n", filename);
                return 1;
        }
        size = sbuf.st_size;

        if ((fp1 = fopen(filename, "rb")) == NULL) {
                fprintf(stderr, "%s: could not open file!\n", filename);
                return 1;
        }

        jpg_buff = malloc(size);
        if (jpg_buff == NULL) {
                fprintf(stderr, "Malloc failed miserably!\n");
                return 1;
        }

        data_io_size = fread(jpg_buff, 1, size, fp1);
        if (data_io_size != (size_t)(size)) {
                fprintf(stderr, "%s: EOF while reading input!\n", filename);
                return 1;
        }
        fclose(fp1);


        /* Check that the file is effectively a JPEG */

        if (read_two() != 0xFFD8)
                errorxt("Input is not a JPEG file");

        /* Scan markers until EOI and treat SOS */
        do {
                marker = next_marker();
                if (marker == M_SOS) {
                        skip_SOS(); /* Jump to the end of the scan */

                        /* Increment the scan counter in the output file name */
                        if (out_name[7]!='9')
                                ++out_name[7];
                        else {
                                out_name[7]='0';
                                if (out_name[6]!='9')
                                        ++out_name[6];
                                else {
                                        out_name[6]='0';
                                        ++out_name[5]; /* 999 scans ought to be enough for anybody */
                                }
                        }

                        /* Write everything from the begining of the file to the end of the current scan */
                        fp1 = fopen(out_name, "wb");
                        if (fp1 == NULL) {
                                fprintf(stderr, "Could not open output file: %s.\n", out_name);
                                return 1;
                        }

                        data_io_size = fwrite(jpg_buff, 1, cur_pos, fp1);
                        if (data_io_size != cur_pos) {
                                errorxt("Could not write entire output file!");
                        }

                        /* Add an End of Image marker at the end of the file */

                        data_io_size = fwrite(ffd9, 1, 2, fp1);
                        if (data_io_size != 2) {
                                errorxt("Could not add End Of Image to the output file!");
                        }
                        fclose(fp1);
                }
                else if (marker != M_EOI) { /* Anything else is skipped */
                        skip_marker();
                }
        } while (marker != M_EOI); /* End of Image: we are done */

        return 0;
}
