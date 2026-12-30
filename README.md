# Peta Teduh

Peta interaktif untuk menemukan taman, air minum, dan tempat beristirahat di sekitar Bandung atau lokasi perangkat.

## Data

- Peta dasar dan lokasi publik berasal dari [OpenStreetMap](https://www.openstreetmap.org/copyright) melalui layanan ubin OSM dan Overpass API.
- Cuaca terkini diambil dari [Open-Meteo](https://open-meteo.com/).
- Data diperbarui saat halaman dibuka, setiap 10 menit, dan melalui tombol **Perbarui data**. Geser peta untuk mencari lokasi di area lain.
- Akses lokasi perangkat bersifat opsional dan hanya diminta setelah tombol lokasi dipilih.
- Lokasi yang ditambahkan pengguna disimpan di `localStorage` pada perangkat tersebut; lokasi itu belum dibagikan ke pengunjung lain.

## Menjalankan secara lokal

Jalankan server statis dari direktori proyek:

```sh
python3 -m http.server 8000
```

Buka `http://localhost:8000`. Koneksi internet diperlukan untuk ubin peta, titik OpenStreetMap, dan cuaca Open-Meteo.

## Penerbitan

GitHub Actions menerbitkan situs statis ini ke GitHub Pages setiap kali perubahan masuk ke cabang `main`.
