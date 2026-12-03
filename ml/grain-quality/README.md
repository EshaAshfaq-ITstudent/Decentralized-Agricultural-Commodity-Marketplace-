# Wheat grain image feasibility and baseline

WheatVision v1 is feasible for a small binary experiment on controlled smartphone images of individual wheat seeds. The record describes seeds from a local grain market, photographed on a plain white background under consistent natural lighting. Shinde et al. published the three downloadable ZIP archives under CC BY 4.0. Keep the dataset attribution with any copies or adaptations. [WheatVision v1, Mendeley Data](https://data.mendeley.com/datasets/bx27hg9vwd/1)

GrainSet is an alternative for richer defect labels and multiple commodities. Its specialized instrumentation changes the image domain and its CC BY-NC-SA 4.0 license limits use. The Pakistani varietal-purity dataset is relevant to local varieties, but its primary task is variety identification and its archive is 9.6 GB. [GrainSet](https://grainnet.github.io/GrainSet.html) and [Pakistani wheat varietal-purity data](https://zenodo.org/records/15347286)

## Reproduce

Download the three original ZIP files, `train.zip`, `valid.zip`, and `test.zip`, from the WheatVision record into a folder outside the repository. The script checks published SHA-256 hashes and reads the images directly from the archives. Use Python 3.14 and run the following from the repository root:

```sh
python -m pip install -r ml/grain-quality/requirements.txt
python ml/grain-quality/baseline.py /path/to/wheatvision
```

The experiment uses only the publisher's `healthy` and `damage` image folders. The other named folders and segmentation masks are outside this binary experiment. The published training and test archives share 633 filename stems before the `.rf.` suffix. To keep apparent variants of the same source photo together, the script pools the archives and uses the first fold of a fixed-seed stratified group split. It checks for overlapping stems and identical decoded images across the resulting partitions.

The baseline fits class-weighted logistic regression on 24 x 24 RGB thumbnails and compares it with a majority-class predictor. Metrics give each source stem equal weight across its image variants.

## Results from 2026-12-03

Fitted on 3,345 images (1,115 source stems) and evaluated on 837 images (279 source stems).

| Model | Accuracy | Macro F1 | Healthy F1 | Damage F1 | Damage recall |
| --- | ---: | ---: | ---: | ---: | ---: |
| Majority classifier | 0.681 | 0.405 | 0.810 | 0.000 | 0.000 |
| Thumbnail logistic regression | 0.738 | 0.720 | 0.792 | 0.648 | 0.757 |

At image level, the logistic model predicted 416 of 570 healthy images and 202 of 267 damage images correctly. This holdout controls for shared filename stems and exact duplicate images. Capture session, lot and location independence remain unverified. The result covers these two dataset labels under controlled capture conditions. Before using model output in the inspection flow, evaluate on independently collected lots and phones, and retain inspector review before certificate issuance.
