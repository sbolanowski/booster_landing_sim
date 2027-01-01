"""OpenCV multi-scale LZ-1 pad fiducial detector and JPEG camera frame encoder."""

from __future__ import annotations

from typing import Final

import cv2
import numpy as np

from sim_core.config.models import PadFiducialsConfig
from sim_core.domain.enums import CameraId
from sim_core.domain.value_objects import PadFiducialDetection
from sim_core.infrastructure.vision.lz1_pad import resolve_aruco_dictionary
from sim_core.infrastructure.vision.plasma_optics import apply_plasma_edge_glow

_RGB_CHANNELS: Final[int] = 3


class OpenCvPadDetector:
    """OpenCV-backed implementation of `PadVisionPort` detecting macro & micro LZ-1 fiducials."""

    def __init__(self, fiducials_config: PadFiducialsConfig, jpeg_quality: int) -> None:
        """Initialize the OpenCV multi-scale ArUco detector and JPEG encoder."""
        self._config = fiducials_config
        self._base_jpeg_quality = jpeg_quality
        self._jpeg_quality = jpeg_quality
        self._macro_ids = frozenset(fiducials_config.macro_marker_ids)
        self._micro_ids = frozenset(fiducials_config.micro_marker_ids)
        self._allowed_ids = self._macro_ids | self._micro_ids

        dictionary = resolve_aruco_dictionary(fiducials_config.dictionary_name)
        parameters = cv2.aruco.DetectorParameters()
        self._detector = cv2.aruco.ArucoDetector(dictionary, parameters)

    @property
    def jpeg_quality(self) -> int:
        """Return current adaptive JPEG compression quality (45-92)."""
        return self._jpeg_quality

    def set_adaptive_jpeg_quality(self, quality: int) -> int:
        """Adapt JPEG compression quality dynamically based on OSMesa render latency."""
        self._jpeg_quality = max(45, min(92, int(quality)))
        return self._jpeg_quality

    def encode_jpeg_array(
        self,
        rgb_array: np.ndarray,
        plasma_index: float = 0.0,
        heat_flux_kwpm2: float = 0.0,
        camera_id: CameraId = CameraId.INTERSTAGE,
    ) -> bytes:
        """Encode an RGB uint8 NumPy array into JPEG bytes with optional optical plasma glow."""
        if plasma_index > 0.03:
            rgb_array = apply_plasma_edge_glow(
                rgb_array,
                plasma_index=plasma_index,
                heat_flux_kwpm2=heat_flux_kwpm2,
                camera_id=camera_id,
            )
        bgr_array = cv2.cvtColor(rgb_array, cv2.COLOR_RGB2BGR)
        return self._encode_bgr(bgr_array)

    def encode_jpeg(self, rgb_bytes: bytes, width_px: int, height_px: int) -> bytes:
        """Encode raw RGB24 bytes into a JPEG payload."""
        rgb_array = np.frombuffer(rgb_bytes, dtype=np.uint8).reshape(
            (height_px, width_px, _RGB_CHANNELS)
        )
        return self.encode_jpeg_array(rgb_array)

    def detect_and_encode_jpeg_array(
        self,
        rgb_array: np.ndarray,
        run_detection: bool = True,
        plasma_index: float = 0.0,
        heat_flux_kwpm2: float = 0.0,
    ) -> tuple[tuple[PadFiducialDetection, ...], bytes]:
        """Detect macro/micro LZ-1 markers (when in range) and encode JPEG with plasma glow."""
        if plasma_index > 0.03:
            rgb_array = apply_plasma_edge_glow(
                rgb_array,
                plasma_index=plasma_index,
                heat_flux_kwpm2=heat_flux_kwpm2,
                camera_id=CameraId.BELLY,
            )
        bgr_array = cv2.cvtColor(rgb_array, cv2.COLOR_RGB2BGR)
        if not run_detection:
            return ((), self._encode_bgr(bgr_array))

        gray = cv2.cvtColor(bgr_array, cv2.COLOR_BGR2GRAY)
        corners_list, ids_array, _ = self._detector.detectMarkers(gray)
        detections: list[PadFiducialDetection] = []

        if ids_array is not None and len(ids_array) > 0:
            for corners_item, raw_id in zip(corners_list, ids_array.flatten(), strict=True):
                marker_id = int(raw_id)
                if marker_id not in self._allowed_ids:
                    continue
                tier = "MACRO" if marker_id in self._macro_ids else "MICRO"
                pts = corners_item.reshape(4, 2)
                cx = float(np.mean(pts[:, 0]))
                cy = float(np.mean(pts[:, 1]))
                corners_tuple = tuple((float(pt[0]), float(pt[1])) for pt in pts)
                detections.append(
                    PadFiducialDetection(
                        marker_id=marker_id,
                        tier=tier,
                        center_px=(cx, cy),
                        corners_px=corners_tuple,
                    )
                )

        detections.sort(key=lambda item: item.marker_id)
        return (tuple(detections), self._encode_bgr(bgr_array))

    def detect_and_encode_jpeg(
        self, rgb_bytes: bytes, width_px: int, height_px: int
    ) -> tuple[tuple[PadFiducialDetection, ...], bytes]:
        """Detect macro (IDs 0-3) and micro (IDs 4-7) LZ-1 markers and encode clean JPEG."""
        rgb_array = np.frombuffer(rgb_bytes, dtype=np.uint8).reshape(
            (height_px, width_px, _RGB_CHANNELS)
        )
        return self.detect_and_encode_jpeg_array(rgb_array, run_detection=True)

    def _encode_bgr(self, bgr_array: np.ndarray) -> bytes:
        """Encode a BGR OpenCV image array into JPEG bytes."""
        success, encoded = cv2.imencode(
            ".jpg",
            bgr_array,
            [int(cv2.IMWRITE_JPEG_QUALITY), self._jpeg_quality],
        )
        if not success:
            raise RuntimeError("OpenCV failed to encode camera frame to JPEG.")
        return encoded.tobytes()
