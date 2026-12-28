/*
 * ttunlov_app_config.h
 *
 * Stable C ABI contract between generated app_config.c and prebuilt
 * libhost_runtime.a (spec.md §4.3, Architecture ADR 2).
 */
#ifndef TTUNLOV_APP_CONFIG_H
#define TTUNLOV_APP_CONFIG_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

struct SHUnit;

typedef void (*ttunlov_module_register_fn)(void *native_registry);
typedef int (*ttunlov_ui_main_loop_fn)(int argc, char **argv);

typedef struct ttunlov_app_config {
  const char *project_id;
  struct SHUnit *(*export_unit_fn)(void);
  const ttunlov_module_register_fn *module_initializers;
  size_t module_initializer_count;
  ttunlov_ui_main_loop_fn ui_main_loop_hook;
  const uint8_t *embedded_vfs_data;
  size_t embedded_vfs_len;
  const uint8_t *embedded_sourcemap_data;
  size_t embedded_sourcemap_len;
} ttunlov_app_config_t;

extern const ttunlov_app_config_t ttunlov_app_config;

#ifdef __cplusplus
}
#endif

#endif /* TTUNLOV_APP_CONFIG_H */
