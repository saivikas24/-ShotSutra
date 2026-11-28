
import torch
import torch.nn as nn

from torchvision.models import efficientnet_b0


class CricketShotFineTuneModel(nn.Module):

    def __init__(self, num_classes=15, hidden_size=256):

        super().__init__()

        # Load pretrained EfficientNetB0
        backbone = efficientnet_b0(weights=None)

        self.cnn = backbone.features
        self.pool = backbone.avgpool

        # Freeze all CNN layers initially
        for parameter in self.cnn.parameters():
            parameter.requires_grad = False

        # Unfreeze the final two EfficientNet blocks
        for block in self.cnn[-2:]:
            for parameter in block.parameters():
                parameter.requires_grad = True

        # GRU learns movement across video frames
        self.gru = nn.GRU(
            input_size=1280,
            hidden_size=hidden_size,
            num_layers=1,
            batch_first=True
        )

        # Classification head
        self.classifier = nn.Sequential(
            nn.Dropout(0.3),
            nn.Linear(hidden_size, 128),
            nn.ReLU(),
            nn.Dropout(0.2),
            nn.Linear(128, num_classes)
        )

    def train(self, mode=True):

        super().train(mode)

        # Keep frozen CNN blocks in evaluation mode
        # Allow trainable blocks to follow training mode
        for index, block in enumerate(self.cnn):
            if index < len(self.cnn) - 2:
                block.eval()

        return self

    def forward(self, video):

        # Input: [batch, 16, 3, 224, 224]

        batch_size, frames, channels, height, width = video.shape

        video = video.reshape(
            batch_size * frames,
            channels,
            height,
            width
        )

        # Extract visual features
        # Gradients are enabled for trainable CNN blocks
        features = self.cnn(video)

        features = self.pool(features)
        features = torch.flatten(features, 1)

        # Restore video sequence
        features = features.reshape(
            batch_size,
            frames,
            1280
        )

        # Learn temporal information
        output, hidden = self.gru(features)

        final_features = output[:, -1, :]

        # Predict cricket shot
        logits = self.classifier(final_features)

        return logits
