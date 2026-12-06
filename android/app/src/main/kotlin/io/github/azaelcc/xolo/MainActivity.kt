package io.github.azaelcc.xolo

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import io.github.azaelcc.xolo.protocol.contract.GatewayContractInfo
import io.github.azaelcc.xolo.ui.theme.XoloTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            XoloTheme {
                Placeholder()
            }
        }
    }
}

@Composable
private fun Placeholder() {
    Scaffold { padding ->
        Column(
            modifier = Modifier.fillMaxSize().padding(padding).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(stringResource(R.string.placeholder_title), style = MaterialTheme.typography.headlineMedium)
            Text(stringResource(R.string.placeholder_body, GatewayContractInfo.HERMES_COMMIT.take(12)))
        }
    }
}

@Preview
@Composable
private fun PlaceholderPreview() {
    XoloTheme { Placeholder() }
}
