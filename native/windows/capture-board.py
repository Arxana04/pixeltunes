"""Capture the Widgets compositor surface on the disposable Windows 11 runner."""
import sys
from windows_capture import WindowsCapture

capture = WindowsCapture(cursor_capture=False, window_hwnd=int(sys.argv[1]))


@capture.event
def on_frame_arrived(frame, capture_control):
    frame.save_as_image(sys.argv[2])
    capture_control.stop()


@capture.event
def on_closed():
    print("Widgets closed")


capture.start()
