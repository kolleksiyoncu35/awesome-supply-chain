# Konfrut – Sürükle-bırak stok ve sevkiyat Gantt modülü

Fabrika bazında hammadde stoklarını, fabrika önündeki ve yoldaki araçları, ETA'ları ve
72 saatlik üretim sürekliliğini tek ekranda gösteren, **çalışan** bir prototip.
Yoldaki (mavi) sevkiyat blokları zaman ekseninde sürüklendiğinde stok projeksiyonu,
kritik stok uyarısı ve üretim duruş riski sürükleme sırasında anında yeniden hesaplanır.

> **Veri:** Varsayılan veri seti `src/demo-data.js` içindeki **sentetik DEMO** verisidir.
> Fabrika, tedarikçi, plaka ve sevkiyat numaralarının hepsi `DEMO` ile işaretlidir ve
> ekranın üstünde "DEMO VERİ" etiketi görünür. Gerçek ERP/lojistik verisi değildir.

## Çalıştırma

Derleme adımı ve bağımlılık yok (vanilla ES modules).

```bash
cd implementations/konfrut-stock-gantt
npm start            # http://localhost:8080
```

```bash
npm test             # simülasyon motoru birim testleri (node:test)
```

```bash
npm run e2e          # Playwright + Chromium ile uçtan uca sürükle-bırak testi
```

## Özellikler

| Alan | Ne yapar |
|---|---|
| KPI şeridi | Fabrika önündeki araç, yoldaki araç, fabrikada bekleyen hammadde (t), yoldaki hammadde (t), mevcut stokla üretim süresi (sa/gün), 72 saatte riskli ürün grupları, tahmini üretim duruş riski |
| Gantt | Ürün grubu → fabrika satırları; stok eğrisi, emniyet stoğu çizgisi, yeşil "mevcut stok" çubuğu, mavi (yolda, sürüklenebilir) ve gri (zirai onaylı, araç organizasyonu) bloklar, turuncu kritik alan, kırmızı-açık duruş alanı |
| Kırmızı çizgiler | **Şimdi:** düz çizgi + dolu etiket. **Stok tükenme:** kesikli çizgi + çerçeveli etiket + eğri üzerinde ✕ |
| Sürükle-bırak | 15 dk adım (Shift: 1 dk), kenara gelince otomatik kaydırma, sürükleme sırasında canlı önizleme, bırakınca "Geri al" bildirimi |
| Klavye | Blok odaktayken ←/→ 1 sa, Shift+←/→ 6 sa; Enter detay; Ctrl+Z / Ctrl+Y |
| Detay paneli | Tüm sevkiyat alanları, başlangıç planı vs aktif senaryo etkisi, tarih girişi ve ±1/6/12 sa düğmeleri |
| Senaryolar | Mevcut plan, +6 / +12 / +24 sa gecikme, Manuel plan; karşılaştırma tablosu (duruş süresi, ilk tükenme, kayıp üretim, kritik altı süre, riskli ürünler, ürün bazında sonuç) |
| Geri alma | Geri al / Yinele (200 adım), "Başlangıç planına dön" |
| Görünüm | Saatlik (yatay kaydırma) ve 24 saatlik (3 gün tek ekranda); fabrika filtresi; mobil uyumlu |

## Hesaplama kuralları (`src/simulation.js`)

1. Stok, ölçüm zamanından itibaren saatlik tüketimle doğrusal azalır; sıfırın altına inmez.
2. Yoldaki sevkiyat varış anına kadar stoğa eklenmez; varışta tonajın tamamı eklenir.
3. Birden fazla varış kümülatif işlenir; varış, sürmekte olan bir duruşu bitirebilir.
4. ETA değişince (sürükleme, senaryo, detay paneli) tüm projeksiyon yeniden hesaplanır.
5. Stok emniyet stoğunun altına inince kritik uyarı, sıfıra inince duruş zamanı, duruş süresi ve
   kayıp üretim (duruş saati × saatlik tüketim) üretilir.
6. Fabrika önündeki (`AT_GATE`) araçlar kullanılabilir stok sayılır. ETA'sı geçmiş ama ulaşmamış
   araç "şimdi" varmış kabul edilir ve ayrıca uyarı verilir.
7. Simülasyon ufku 72 saattir. Gecikme senaryoları yoldaki ve planlanan sevkiyatlara uygulanır.
8. Manuel plan, kaynak ETA'ya göre **fark** olarak tutulur; kaynak veri hiç değiştirilmez.
   Gecikme senaryosundayken sürükleme yapılırsa manuel plan o senaryodan türetilir.

## Mimari

```
index.html, styles.css
src/domain.js       veri sözleşmesi, normalize + doğrulama (hatalı kayıt reddedilir, tahmin edilmez)
src/datasource.js   DemoDataSource | RestDataSource (ERP/TMS, polling veya SSE) | JsonDataSource
src/demo-data.js    DEMO veri üreticisi (ham sözleşme formatında, normalizer'dan geçer)
src/simulation.js   saf fonksiyonlar: senaryo ETA'ları, olay tabanlı stok projeksiyonu, özetler
src/store.js        plan durumu, geri al/yinele, canlı veri gelince uzlaştırma
src/gantt.js        zaman çizelgesi, şerit (lane) yerleşimi, sürükle-bırak, klavye
src/app.js          KPI, uyarılar, karşılaştırma, detay paneli, bağlama
```

Gerçek zamanlı akış: veri kaynağının `subscribe()` metodu yeni veri geldiğinde `applyData`
çağırır; kullanıcının manuel ETA farkları korunur, varmış/iptal edilmiş sevkiyatlarınki düşer.
"Şimdi" çizgisi ve tüketim her dakika ilerler.

### Gerçek veriye bağlama

```html
<script>
  window.KONFRUT_GANTT_CONFIG = {
    source: 'rest',
    baseUrl: 'https://erp-gateway.example/api/v1',   // kendi uç noktanız
    streamUrl: 'https://erp-gateway.example/api/v1/stream', // opsiyonel SSE
    pollMs: 60000
  };
</script>
```

Kaynağa ulaşılamazsa ekranda hata gösterilir; **DEMO veriye sessizce geçilmez.**
Arayüzdeki "Kendi verinizi deneyin" bölümüne aynı formatta JSON yapıştırılarak da denenebilir.

## Veri sözleşmesi

`GET {baseUrl}/stock-positions` → ürün/fabrika başına bir kayıt:

| Alan | Tip | Açıklama |
|---|---|---|
| `productId`, `productName` | string | Ürün grubu (ör. ERP malzeme grubu) |
| `factoryId`, `factoryName` | string | Fabrika / üretim yeri |
| `stockTons` | number | Mevcut kullanılabilir stok (t) |
| `hourlyConsumptionTons` | number | Saatlik üretim tüketimi (t/sa) |
| `dailyConsumptionTons` | number | Günlük tüketim (t/gün); saatlik yoksa /24 ile türetilir |
| `safetyStockTons` | number | Minimum emniyet stoğu (t) |
| `productionCapacityTonsPerHour` | number? | Üretim kapasitesi |
| `stockMeasuredAt` | ISO 8601 | Stok ölçüm zamanı (zorunlu) |

`GET {baseUrl}/shipments?from=&to=` → sevkiyat başına bir kayıt:

| Alan | Tip | Açıklama |
|---|---|---|
| `shipmentId` | string | Sevkiyat no |
| `productId`, `factoryId` | string | Stok kaydıyla eşleşmeli, eşleşmezse reddedilir |
| `supplier` | string | Tedarikçi / tüccar |
| `vehiclePlates` | string[] | Araç plakaları |
| `vehicleCount` | number | Araç sayısı |
| `tons` | number | Toplam tonaj |
| `departureAt` | ISO 8601? | Çıkış zamanı |
| `plannedLoadingAt` | ISO 8601? | Planlanan yükleme (gri sevkiyatlar) |
| `etaAt` | ISO 8601 | Tahmini varış (UNLOADED/CANCELLED hariç zorunlu) |
| `actualArrivalAt` | ISO 8601? | Gerçek varış |
| `status` | enum | `PLANNED` · `IN_TRANSIT` · `AT_GATE` · `UNLOADED` · `CANCELLED` |

`UNLOADED` sevkiyatlar stok ölçümüne dahil kabul edilir ve tekrar eklenmez.
