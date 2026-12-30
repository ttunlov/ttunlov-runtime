//! Zero-GTK Linux `x86-64` display backend backed by `winit` Wayland/X11 monitor queries
//! with a deterministic virtual primary display fallback for headless environments.

use winit::application::ApplicationHandler;
use winit::event::WindowEvent;
use winit::event_loop::{ActiveEventLoop, EventLoop};
use winit::monitor::MonitorHandle;
use winit::platform::wayland::EventLoopBuilderExtWayland;
use winit::platform::x11::EventLoopBuilderExtX11;
use winit::window::WindowId;

use crate::{
    DisplayDescriptor, SafeAreaInsets, millihertz_to_hertz, normalize_scale_factor,
    parse_displays_json, physical_to_logical_bounds, virtual_primary_display,
};

/// Queries connected Wayland/X11 displays, preferring live descriptors published by the
/// active `winit` event loop before falling back to a standalone monitor query.
#[must_use]
pub fn query_linux_displays() -> Vec<DisplayDescriptor> {
    if !ttunlov_host_runtime::has_display_server() {
        return vec![virtual_primary_display()];
    }

    if let Some(published_json) = ttunlov_host_runtime::active_displays_json()
        && let Some(displays) = parse_displays_json(&published_json)
    {
        return displays;
    }

    let queried_displays = query_winit_monitors();
    if queried_displays.is_empty() {
        vec![virtual_primary_display()]
    } else {
        queried_displays
    }
}

#[derive(Default)]
struct MonitorQueryHandler {
    displays: Vec<DisplayDescriptor>,
    completed: bool,
}

impl ApplicationHandler for MonitorQueryHandler {
    fn can_create_surfaces(&mut self, event_loop: &dyn ActiveEventLoop) {
        if self.completed {
            return;
        }
        self.completed = true;
        let primary_name = event_loop
            .primary_monitor()
            .and_then(|monitor| monitor.name().map(std::borrow::Cow::into_owned));
        let mut has_primary = false;

        for (monitor_index, monitor) in event_loop.available_monitors().enumerate() {
            let descriptor =
                monitor_to_descriptor(&monitor, monitor_index, primary_name.as_deref());
            if descriptor.is_primary {
                has_primary = true;
            }
            self.displays.push(descriptor);
        }

        if !has_primary && let Some(first_display) = self.displays.first_mut() {
            first_display.is_primary = true;
        }
        event_loop.exit();
    }

    fn window_event(
        &mut self,
        _event_loop: &dyn ActiveEventLoop,
        _window_id: WindowId,
        _event: WindowEvent,
    ) {
    }
}

fn query_winit_monitors() -> Vec<DisplayDescriptor> {
    let event_loop_result = std::panic::catch_unwind(|| {
        let mut builder = EventLoop::builder();
        if std::env::var_os("WAYLAND_DISPLAY").is_some_and(|value| !value.is_empty()) {
            EventLoopBuilderExtWayland::with_any_thread(&mut builder, true);
        } else {
            EventLoopBuilderExtX11::with_any_thread(&mut builder, true);
        }
        builder.build()
    });

    let Ok(Ok(mut event_loop)) = event_loop_result else {
        return Vec::new();
    };

    let mut handler = MonitorQueryHandler::default();
    if let Some(run_on_demand) = event_loop.run_on_demand_ext() {
        let _ = run_on_demand.run_app_on_demand(&mut handler);
    }
    handler.displays
}

fn monitor_to_descriptor(
    monitor: &MonitorHandle,
    monitor_index: usize,
    primary_name: Option<&str>,
) -> DisplayDescriptor {
    let name = monitor.name().map(|value| value.to_string());
    let scale_factor = normalize_scale_factor(monitor.scale_factor());
    let position = monitor.position().unwrap_or_default();
    let current_mode = monitor.current_video_mode();
    let (width, height, refresh_rate_millihertz) = current_mode.map_or((0, 0, None), |mode| {
        let size = mode.size();
        (
            size.width,
            size.height,
            mode.refresh_rate_millihertz().map(u32::from),
        )
    });
    let bounds = physical_to_logical_bounds(position.x, position.y, width, height, scale_factor);
    let identifier = name
        .as_deref()
        .filter(|text| !text.is_empty())
        .map_or_else(|| format!("monitor-{monitor_index}"), str::to_owned);
    let is_primary = match (primary_name, name.as_deref()) {
        (Some(expected), Some(actual)) => expected == actual,
        _ => monitor_index == 0,
    };

    DisplayDescriptor {
        identifier,
        name,
        is_primary,
        bounds,
        work_area: bounds,
        safe_area_insets: SafeAreaInsets::zero(),
        scale_factor,
        refresh_rate_hertz: millihertz_to_hertz(refresh_rate_millihertz),
    }
}
