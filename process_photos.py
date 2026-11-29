import os
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from rembg import remove, new_session


class ZefirPhotoStudio:
    def __init__(
        self,
        input_dir: str = "raw_photos",
        output_dir: str = "images",
        canvas_size: tuple[int, int] = (1000, 1000),
        padding_ratio: float = 0.82,
    ):
        self.input_dir = Path(input_dir)
        self.output_dir = Path(output_dir)
        self.canvas_size = canvas_size
        self.padding_ratio = padding_ratio
        self.output_dir.mkdir(parents=True, exist_ok=True)
        # Используем стандартную модель u2net (хорошо держит края упаковки и лепестков)
        self.session = new_session("u2net")

    def _create_studio_gradient(self) -> Image.Image:
        """Создаёт мягкий радиальный кремово-пудровый фон как в фотостудии."""
        w, h = self.canvas_size
        y, x = np.ogrid[:h, :w]
        center_x, center_y = w / 2, h * 0.45
        dist = np.sqrt((x - center_x) ** 2 + (y - center_y) ** 2)
        max_dist = np.sqrt((w / 2) ** 2 + (h / 2) ** 2)
        ratio = np.clip(dist / max_dist, 0, 1)

        # Центр: тёплый молочный (253, 250, 247), края: мягкий пудрово-бежевый (237, 227, 218)
        top_color = np.array([253, 250, 247], dtype=np.float32)
        edge_color = np.array([237, 227, 218], dtype=np.float32)

        bg_array = top_color * (1 - ratio[..., None]) + edge_color * ratio[..., None]
        return Image.fromarray(bg_array.astype(np.uint8), mode="RGB").convert("RGBA")

    def _create_drop_shadow(self, cutout: Image.Image) -> Image.Image:
        """Генерирует мягкую естественную тень под объектом."""
        alpha = cutout.split()[3]
        shadow = Image.new("RGBA", cutout.size, (95, 75, 65, 0))
        shadow_alpha = alpha.point(lambda p: int(p * 0.28))
        shadow.putalpha(shadow_alpha)
        shadow = shadow.filter(ImageFilter.GaussianBlur(radius=22))
        return shadow

    def process_single(self, image_path: Path) -> None:
        with Image.open(image_path) as img:
            img = img.convert("RGBA")

            # 1. Вырезаем фон
            cutout = remove(img, session=self.session)

            # 2. Обрезаем пустые прозрачные края вокруг букета
            bbox = cutout.getbbox()
            if not bbox:
                print(f"[Пропуск] Не удалось найти объект на {image_path.name}")
                return
            cutout = cutout.crop(bbox)

            # 3. Масштабируем так, чтобы букет занимал ~82% кадра с аккуратными полями
            target_w = int(self.canvas_size[0] * self.padding_ratio)
            target_h = int(self.canvas_size[1] * self.padding_ratio)
            cutout.thumbnail((target_w, target_h), Image.Resampling.LANCZOS)

            # 4. Собираем сцену: фон + тень + букет
            canvas = self._create_studio_gradient()
            shadow = self._create_drop_shadow(cutout)

            paste_x = (self.canvas_size[0] - cutout.width) // 2
            paste_y = (self.canvas_size[1] - cutout.height) // 2

            # Смещаем тень чуть вниз и вправо для объёма
            canvas.alpha_composite(shadow, (paste_x + 8, paste_y + 18))
            canvas.alpha_composite(cutout, (paste_x, paste_y))

            # 5. Сохраняем в оптимизированный JPG (вес ~120-180 КБ)
            out_name = f"{image_path.stem}.jpg"
            out_path = self.output_dir / out_name
            canvas.convert("RGB").save(out_path, "JPEG", quality=88, optimize=True)
            print(f"[Готово] {image_path.name} -> {out_path}")

    def run(self) -> None:
        extensions = {".jpg", ".jpeg", ".png", ".webp"}
        files = [f for f in self.input_dir.iterdir() if f.suffix.lower() in extensions]

        if not files:
            print(f"Положите исходные фото в папку '{self.input_dir}' и запустите скрипт снова.")
            return

        print(f"Найдено фотографий: {len(files)}. Начинаю обработку...")
        for file_path in files:
            try:
                self.process_single(file_path)
            except Exception as e:
                print(f"[Ошибка] {file_path.name}: {e}")


if __name__ == "__main__":
    studio = ZefirPhotoStudio(input_dir="raw_photos", output_dir="images")
    studio.run()